import { useEffect, useSyncExternalStore } from 'react'
import { showUserToast, getUserToast, dismissUserToast } from './user-toast-store'

export type SessionHealthComponent = 'mic' | 'system' | 'stt' | 'llm'
export type SessionHealthStatus = 'ok' | 'warning' | 'error' | 'unknown'

export interface SessionHealthEntry {
  status: SessionHealthStatus
  label: string
}

export interface SessionHealthPayload {
  component: SessionHealthComponent
  status: SessionHealthStatus
  label?: string
  toastMessage?: string
  toastVariant?: 'error' | 'warning'
}

const DEFAULT_LABELS: Record<SessionHealthComponent, string> = {
  mic: 'Mic',
  system: 'System audio',
  stt: 'Transcription',
  llm: 'AI',
}

const initialEntries = (): Record<SessionHealthComponent, SessionHealthEntry> => ({
  mic: { status: 'unknown', label: DEFAULT_LABELS.mic },
  system: { status: 'unknown', label: DEFAULT_LABELS.system },
  stt: { status: 'unknown', label: DEFAULT_LABELS.stt },
  llm: { status: 'unknown', label: DEFAULT_LABELS.llm },
})

type Listener = () => void

let entries = initialEntries()
const toastIds = new Map<SessionHealthComponent, number>()
const listeners = new Set<Listener>()

function emit() {
  listeners.forEach((fn) => fn())
}

export function getSessionHealthEntries(): Record<SessionHealthComponent, SessionHealthEntry> {
  return entries
}

export function resetSessionHealth() {
  entries = initialEntries()
  for (const id of toastIds.values()) {
    if (getUserToast()?.id === id) dismissUserToast()
  }
  toastIds.clear()
  emit()
}

export function reportSessionHealth(payload: SessionHealthPayload) {
  const { component, status, label, toastMessage, toastVariant } = payload
  if (entries[component].status !== status) {
    const id = toastIds.get(component)
    if (id !== undefined && getUserToast()?.id === id) dismissUserToast()
    toastIds.delete(component)
  }
  entries = {
    ...entries,
    [component]: {
      status,
      label: label ?? DEFAULT_LABELS[component],
    },
  }
  emit()

  if (
    (status === 'error' || status === 'warning')
    && toastMessage
    && !toastIds.has(component)
  ) {
    toastIds.set(component, showUserToast({
      message: toastMessage,
      variant: toastVariant ?? (status === 'error' ? 'error' : 'warning'),
    }))
  }
}

export function subscribeSessionHealth(fn: Listener) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function useSessionHealth() {
  useEffect(() => {
    const unsubscribe = window.electronAPI?.onSessionHealth?.(reportSessionHealth)
    return () => {
      unsubscribe?.()
      resetSessionHealth()
    }
  }, [])
  return useSyncExternalStore(subscribeSessionHealth, getSessionHealthEntries)
}
