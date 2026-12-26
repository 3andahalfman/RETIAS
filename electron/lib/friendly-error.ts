const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']+':\s*/i
const NESTED_ERROR_PREFIX = /^Error:\s*/i

const DEFAULT_MESSAGE = 'Something went wrong. Please try again.'

export type FriendlyErrorDomain = 'auth' | 'chat' | 'audio' | 'project' | 'network' | 'generic'

function extractMessage(err: unknown): string {
  const raw =
    err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? '')
  return raw.replace(IPC_ERROR_PREFIX, '').replace(NESTED_ERROR_PREFIX, '').trim()
}

function mapCommonApiErrors(msg: string, original: string): string | null {
  const lower = msg.toLowerCase()

  if (lower.includes('abort') || lower.includes('err_canceled'))
    return 'Request was cancelled.'

  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('etimedout'))
    return 'The request timed out. Please try again.'

  if (
    lower.includes('rate limit')
    || lower.includes('too many requests')
    || lower.includes('429')
  )
    return 'Too many requests. Please wait a moment and try again.'

  if (
    lower.includes('insufficient')
    || lower.includes('credit')
    || lower.includes('quota')
    || lower.includes('billing')
  )
    return 'AI usage limit reached. Check your account or try again later.'

  if (
    lower.includes('invalid api key')
    || lower.includes('incorrect api key')
    || lower.includes('authentication_error')
    || lower.includes('invalid_api_key')
    || (lower.includes('401') && lower.includes('api'))
  )
    return 'AI service authentication failed. Contact support if this persists.'

  if (
    lower.includes('network')
    || lower.includes('fetch failed')
    || lower.includes('enotfound')
    || lower.includes('econnrefused')
    || lower.includes('econnreset')
    || lower.includes('offline')
  )
    return 'Network error. Please check your connection and try again.'

  return null
}

function mapChat(err: unknown): string {
  const original = extractMessage(err)
  const msg = original.toLowerCase()

  const common = mapCommonApiErrors(msg, original)
  if (common) return common

  if (msg.includes('overloaded') || msg.includes('503'))
    return 'The AI service is busy. Please try again in a moment.'

  if (msg.includes('context length') || msg.includes('maximum context'))
    return 'Conversation is too long. Start a new session or ask a shorter question.'

  if (msg.includes('401') || msg.includes('please sign in'))
    return 'Please sign in again to use AI services.'

  return 'Failed to get a response. Please try again.'
}

export function friendlyError(domain: FriendlyErrorDomain, err: unknown): string {
  if (domain === 'chat') return mapChat(err)
  if (domain === 'network') {
    const mapped = mapCommonApiErrors(extractMessage(err).toLowerCase(), extractMessage(err))
    return mapped ?? 'Network error. Please check your connection and try again.'
  }
  if (domain === 'audio')
    return 'Audio capture failed. Check microphone and screen-share permissions.'
  if (domain === 'project')
    return 'Could not complete that project action. Please try again.'
  const mapped = mapCommonApiErrors(extractMessage(err).toLowerCase(), extractMessage(err))
  return mapped ?? DEFAULT_MESSAGE
}
