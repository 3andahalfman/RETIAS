import '@anthropic-ai/sdk/shims/web'
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'

type Service = 'anthropic' | 'openai' | 'deepgram'

async function gatewayRequest(service: Service, body: unknown, signal?: AbortSignal | null) {
  // Load after Electron's runtime settings and encrypted session storage are ready.
  const { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } = await import('./supabase.js')
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session?.access_token) throw new Error('Please sign in to use AI services.')
  if (typeof body !== 'string') throw new Error('Expected a JSON request.')
  return fetch(new URL('/functions/v1/ai-gateway/' + service, SUPABASE_URL), {
    method: 'POST',
    redirect: 'error',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + data.session.access_token,
      'Content-Type': 'application/json',
    },
    body,
    signal,
  })
}

// Keep the SDKs' stream and tool parsers. Only JSON and cancellation cross the
// custom transport, never the SDK's default URL, credentials or headers.
export const anthropic = new Anthropic({
  apiKey: 'gateway',
  authToken: null,
  maxRetries: 0,
  fetch: (_, init) => gatewayRequest('anthropic', init?.body, init?.signal),
})

export const openai = new OpenAI({
  apiKey: 'gateway',
  maxRetries: 0,
  fetch: (_, init) => gatewayRequest('openai', init?.body, init?.signal),
})

export async function transcriptionGrant(): Promise<string> {
  const response = await gatewayRequest('deepgram', '{}', AbortSignal.timeout(15_000))
  if (!response.ok) throw new Error(`Transcription authorization failed (HTTP ${response.status}).`)
  const grant = await response.json()
  if (!grant.access_token) throw new Error('Missing transcription grant.')
  return grant.access_token
}
