import { useSyncExternalStore } from 'react'

export type UserToastVariant = 'error' | 'warning' | 'info'

export interface UserToastOptions {
  message: string
  variant?: UserToastVariant
  actionLabel?: string
  onAction?: () => void
}

export interface UserToastState extends UserToastOptions {
  id: number
  variant: UserToastVariant
}

type Listener = () => void

let nextId = 0
let toast: UserToastState | null = null
let dismissTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<Listener>()

function emit() {
  listeners.forEach((fn) => fn())
}

function clearDismissTimer() {
  if (dismissTimer) {
    clearTimeout(dismissTimer)
    dismissTimer = null
  }
}

export function showUserToast(options: UserToastOptions) {
  clearDismissTimer()
  const variant = options.variant ?? 'info'
  toast = {
    id: ++nextId,
    message: options.message,
    variant,
    actionLabel: options.actionLabel,
    onAction: options.onAction,
  }
  emit()

  if (variant === 'info') {
    dismissTimer = setTimeout(() => {
      dismissUserToast()
    }, 6000)
  }
  return toast.id
}

export function dismissUserToast() {
  clearDismissTimer()
  if (!toast) return
  toast = null
  emit()
}

export function getUserToast(): UserToastState | null {
  return toast
}

export function subscribeUserToast(fn: Listener) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function useUserToast() {
  return useSyncExternalStore(subscribeUserToast, getUserToast)
}
