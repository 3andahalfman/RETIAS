import { useUserToast, dismissUserToast } from '../lib/user-toast-store'

export default function UserToast() {
  const toast = useUserToast()
  if (!toast) return null

  const dismissible = toast.variant === 'error' || toast.variant === 'warning'

  return (
    <div
      className={`user-toast user-toast--${toast.variant}`}
      role={toast.variant === 'error' ? 'alert' : 'status'}
    >
      <span className="user-toast-message">{toast.message}</span>
      {toast.actionLabel && toast.onAction && (
        <button
          type="button"
          className="user-toast-action"
          onClick={() => {
            toast.onAction?.()
            dismissUserToast()
          }}
        >
          {toast.actionLabel}
        </button>
      )}
      {dismissible && (
        <button
          type="button"
          className="user-toast-dismiss"
          onClick={dismissUserToast}
          aria-label="Dismiss"
        >
          ✕
        </button>
      )}
    </div>
  )
}
