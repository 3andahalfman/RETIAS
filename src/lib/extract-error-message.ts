const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']+':\s*/i
const NESTED_ERROR_PREFIX = /^Error:\s*/i

/** Strip Electron IPC wrapper text and nested "Error:" prefixes. */
export function extractErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? '')
  return raw.replace(IPC_ERROR_PREFIX, '').replace(NESTED_ERROR_PREFIX, '').trim()
}

/** @deprecated Use extractErrorMessage */
export const extractAuthErrorMessage = extractErrorMessage
