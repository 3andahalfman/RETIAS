import {
  useSessionHealth,
  type SessionHealthComponent,
  type SessionHealthStatus,
} from '../lib/session-health-store'

interface Props {
  micActive: boolean
  systemActive: boolean
}

const ORDER: SessionHealthComponent[] = ['mic', 'system', 'stt', 'llm']

function statusClass(status: SessionHealthStatus): string {
  return `session-health-dot session-health-dot--${status}`
}

export default function SessionHealthStrip({ micActive, systemActive }: Props) {
  const entries = useSessionHealth()

  return (
    <div className="session-health-strip" aria-label="Session health">
      {ORDER.map((key) => {
        const disabled = (key === 'mic' && !micActive) || (key === 'system' && !systemActive)
          || (key === 'stt' && !micActive && !systemActive)
        const entry = disabled ? { status: 'unknown' as const, label: key === 'mic' ? 'Mic off' : key === 'system' ? 'System audio off' : 'Transcription paused' } : entries[key]
        return (
          <span key={key} className="session-health-item" title={entry.label}>
            <span className={statusClass(entry.status)} aria-hidden />
            <span className="session-health-label">{entry.label}</span>
          </span>
        )
      })}
    </div>
  )
}
