// Only the user's Supabase session crosses the desktop/backend boundary.
const project = Deno.env.get('SUPABASE_URL')!
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const maxBytes = 12 * 1024 * 1024
const claudeModels = ['claude-sonnet-4-6', 'claude-haiku-4-5-20251001', 'claude-opus-4-5']
const noStore = { 'Cache-Control': 'no-store' }

function failure(status: number, message: string) {
  return Response.json({ type: 'error', error: { type: 'gateway_error', message } }, { status, headers: noStore })
}

async function readPayload(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxBytes) return null
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for await (const chunk of request.body) {
    size += chunk.length
    if (size > maxBytes) return null
    text += decoder.decode(chunk, { stream: true })
  }
  try {
    return JSON.parse(text + decoder.decode())
  } catch {
    return null
  }
}

async function withinQuota(user: string, speech: boolean, premium: boolean) {
  const response = await fetch(project + '/rest/v1/rpc/consume_retias_ai_quota', {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: 'Bearer ' + serviceKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_user_id: user,
      p_service: speech ? 'speech' : 'text',
      p_per_minute: speech ? 6 : (premium ? 60 : 20),
      p_per_day: speech ? (premium ? 240 : 30) : (premium ? 2000 : 100),
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('Quota check failed')
  return await response.json() === true
}

async function handle(request: Request) {
  if (request.method !== 'POST') return failure(405, 'POST required.')
  const route = new URL(request.url).pathname.split('/').pop()
  if (route !== 'anthropic' && route !== 'openai' && route !== 'deepgram') {
    return failure(404, 'Unknown service.')
  }
  const authorization = request.headers.get('authorization')
  if (!authorization || !/^Bearer [^\s]+$/i.test(authorization)) return failure(401, 'Please sign in.')
  // Verify the access token against Auth on every call, including after plan changes.
  const auth = await fetch(project + '/auth/v1/user', {
    headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: authorization },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  if (!auth.ok) return failure(auth.status >= 500 ? 503 : 401, 'Could not verify your session.')
  const user = await auth.json()
  if (!user.id || user.is_anonymous || !user.email_confirmed_at) return failure(403, 'Verified account required.')
  const premium = user.app_metadata?.is_premium === true || user.app_metadata?.is_premium_plus === true
    || user.email?.toLowerCase() === 'juliaodaramola@gmail.com'

  const speech = route === 'deepgram'
  const key = Deno.env.get(route.toUpperCase() + '_API_KEY')
  if (!key) return failure(503, 'This service is awaiting configuration.')
  let body: string | undefined
  let url: string
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (speech) {
    url = 'https://api.deepgram.com/v1/auth/grant'
    headers.set('Authorization', 'Token ' + key)
  } else {
    const input = await readPayload(request)
    const models = route === 'openai' ? ['gpt-4.1-mini'] : claudeModels
    if (!input || !models.includes(input.model) || !Array.isArray(input.messages)
      || !input.messages.length || !Number.isInteger(input.max_tokens)
      || input.max_tokens < 1 || input.max_tokens > 4096) {
      return failure(400, 'Unsupported model, invalid input or request too large.')
    }
    if (!premium && (input.model === 'claude-opus-4-5' || input.tools)) {
      return failure(403, 'Premium access required.')
    }
    // Permit client-side chart tools only. Never forward provider-hosted tools.
    if (input.tools && (!Array.isArray(input.tools) || input.tools.some((tool: { type?: string }) =>
      !tool || (route === 'openai' ? tool.type !== 'function' : tool.type !== undefined)))) {
      return failure(400, 'Unsupported tools.')
    }
    const { model, messages, max_tokens, system, tools, tool_choice } = input
    const stream = input.stream === true
    if (route === 'anthropic') {
      url = 'https://api.anthropic.com/v1/messages'
      headers.set('x-api-key', key)
      headers.set('anthropic-version', '2023-06-01')
      body = JSON.stringify({ model, messages, max_tokens, system, stream, tools })
    } else {
      url = 'https://api.openai.com/v1/chat/completions'
      headers.set('Authorization', 'Bearer ' + key)
      body = JSON.stringify({ model, messages, max_tokens, stream, tools, tool_choice, store: false })
    }
  }
  if (!await withinQuota(user.id, speech, premium)) return failure(429, 'Usage limit reached. Try again later.')
  const upstream = await fetch(url, {
    method: 'POST', headers, body, redirect: 'error',
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(120_000)]),
  })
  if (!upstream.ok) {
    console.warn('Provider request failed', route, upstream.status)
    await upstream.body?.cancel()
    return failure(upstream.status === 429 ? 429 : 502, 'Provider request failed. Please retry.')
  }
  if (speech) {
    const { access_token, expires_in } = await upstream.json()
    if (!access_token || !(expires_in > 0 && expires_in <= 60)) return failure(502, 'Invalid transcription grant.')
    return Response.json({ access_token, expires_in }, { headers: noStore })
  }
  return new Response(upstream.body, {
    headers: { ...noStore, 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' },
  })
}

Deno.serve(async (request) => {
  try {
    return await handle(request)
  } catch {
    return failure(503, 'AI service temporarily unavailable.')
  }
})
