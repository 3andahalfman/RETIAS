import { createClient, LiveTranscriptionEvents } from '@deepgram/sdk'
import { transcriptionGrant } from '../lib/ai-gateway.js'
import { IpcBus, SessionConfig } from '../ipc-bus.js'

/**
 * STT Worker — System Audio Only (Interviewer)
 *
 * Transcribes only the system/speaker audio (what the interviewer says).
 * Mic audio is intentionally excluded — it is only used by VAD for silence detection.
 *
 * All transcripts are labeled as 'interviewer'.
 */

const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000]

export class STTWorker {
  private ipcBus: IpcBus
  private connection: ReturnType<ReturnType<typeof createClient>['listen']['live']> | null = null
  private reconnectAttempt = 0
  private generation = 0
  private keepAlive?: ReturnType<typeof setInterval>
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private running = false
  private connected = false
  private detectedSampleRate: number | null = null
  private chunkCount = 0

  private sysHandler: ((chunk: Int16Array, sampleRate: number) => void) | null = null

  private config: SessionConfig | null = null

  constructor(ipcBus: IpcBus) {
    this.ipcBus = ipcBus
  }

  async start(config?: SessionConfig) {
    if (this.running) this.stop()
    this.config = config || null
    this.reconnectAttempt = 0
    this.running = true

    // Only system audio (interviewer) — mic is used by VAD only, not STT
    this.sysHandler = (chunk: Int16Array, sampleRate: number) => this.handleAudio(chunk, sampleRate)
    this.ipcBus.on('audio:chunk:system', this.sysHandler)
  }

  private handleAudio(chunk: Int16Array, sampleRate: number) {
    if (!this.running) return

    if (this.detectedSampleRate !== sampleRate) {
      console.log(`[STTWorker] Sample rate: ${sampleRate}Hz`)
      this.generation++
      clearInterval(this.keepAlive)
      clearTimeout(this.reconnectTimer)
      this.reconnectAttempt = 0
      this.detectedSampleRate = sampleRate
      this.connected = false
      try { this.connection?.finish() } catch { /* ignore */ }
      this.connection = null
      this.connect(sampleRate)
      return
    }

    if (!this.connected || !this.connection) return

    try {
      const ab = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength)
      this.connection.send(ab)
      this.chunkCount++
      if (this.chunkCount % 40 === 0) {
        console.log(`[STTWorker] ~${Math.round(this.chunkCount * (chunk.length / this.detectedSampleRate!))}s of audio sent`)
      }
    } catch { /* ignore */ }
  }

  private scheduleReconnect(generation: number, sampleRate: number) {
    if (!this.running || generation !== this.generation) return
    const delay = RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt++, RECONNECT_DELAYS_MS.length - 1)]
    const lost = this.reconnectAttempt >= RECONNECT_DELAYS_MS.length
    this.ipcBus.emit('session:health', {
      component: 'stt',
      status: lost ? 'error' : 'warning',
      label: lost ? 'Transcription lost' : 'Reconnecting…',
      toastMessage: lost
        ? 'Live transcription is still unavailable. Check your connection or restart the session.'
        : 'Transcription connection dropped. Reconnecting…',
    })
    this.reconnectTimer = setTimeout(() => {
      if (this.running && generation === this.generation) void this.connect(sampleRate)
    }, delay)
  }

  private async connect(sampleRate: number) {
    const generation = ++this.generation
    try {
      const grant = await transcriptionGrant()
      if (!this.running || generation !== this.generation) return
      const deepgram = createClient(grant, {
        global: { headers: { Authorization: 'Bearer ' + grant } },
      })
      console.log(`[STTWorker] Connecting to Deepgram @ ${sampleRate}Hz (Mono / System Audio)...`)

      this.connection = deepgram.listen.live({
        model: 'nova-2',
        language: 'en-US',
        encoding: 'linear16',
        sample_rate: sampleRate,
        channels: 1,
        interim_results: true,
        punctuate: true,
        smart_format: true,
        endpointing: 300,
        utterance_end_ms: 1000,
      })

      this.connection.on(LiveTranscriptionEvents.Open, () => {
        if (generation !== this.generation) return
        this.connected = true
        this.ipcBus.emit('session:health', { component: 'stt', status: 'ok' })
        this.reconnectAttempt = 0
        this.chunkCount = 0
        console.log(`[STTWorker] ✅ Deepgram connected @ ${sampleRate}Hz (Mono)`)
      })

      this.connection.on(LiveTranscriptionEvents.Transcript, (data) => {
        if (generation !== this.generation) return
        const transcript = data?.channel?.alternatives?.[0]?.transcript
        if (!transcript?.trim()) return

        // All audio is system/speaker — always label as interviewer
        if (data.is_final) {
          this.ipcBus.emit('stt:final', transcript, data.start, data.duration, 'interviewer')
        } else {
          this.ipcBus.emit('stt:partial', transcript, 'interviewer')
        }
      })

      this.keepAlive = setInterval(() => {
        if (generation === this.generation && this.connected && this.connection) {
          try { (this.connection as any).keepAlive() } catch { /* ignore */ }
        }
      }, 10000)

      // A socket error can be followed by a close. Retire it before retrying.
      const disconnect = () => {
        if (generation !== this.generation) return
        this.generation++
        clearInterval(this.keepAlive)
        this.connected = false
        const connection = this.connection
        this.connection = null
        try { connection?.finish() } catch { /* already closed */ }
        this.scheduleReconnect(this.generation, sampleRate)
      }
      this.connection.on(LiveTranscriptionEvents.Close, disconnect)
      this.connection.on(LiveTranscriptionEvents.Error, disconnect)
    } catch {
      if (generation !== this.generation) return
      console.warn('[STTWorker] Could not connect to transcription service.')
      this.scheduleReconnect(generation, sampleRate)
    }
  }

  stop() {
    this.running = false
    clearInterval(this.keepAlive)
    this.generation++
    clearTimeout(this.reconnectTimer)
    this.connected = false

    if (this.sysHandler) {
      this.ipcBus.removeListener('audio:chunk:system', this.sysHandler)
      this.sysHandler = null
    }

    try { this.connection?.finish() } catch { /* ignore */ }
    this.connection = null
    this.detectedSampleRate = null
    console.log('[STTWorker] Stopped')
  }
}

