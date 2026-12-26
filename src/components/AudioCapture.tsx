import { useEffect, useRef } from 'react'
import { reportSessionHealth } from '../lib/session-health-store'

/**
 * AudioCapture — Dual Stream Architecture (Hardware Diarization)
 *
 * Captures up to 2 separate streams:
 * 1. Microphone (Candidate)
 * 2. System Audio (Interviewer / meeting participants)
 *
 * Both are processed through parallel 16kHz AudioContexts for high-quality
 * native browser Sinc resampling, then sent via AudioWorklets to the IPC Bus
 * labeled with their respective source type.
 */

interface Props {
  /** Master enable — when false, all capture stops */
  active: boolean
  /** Capture microphone (default: true when active) */
  micEnabled?: boolean
  /** Capture system/loopback audio (default: true when active) */
  systemEnabled?: boolean
}

type Source = 'mic' | 'system'

function useAudioSource(source: Source, enabled: boolean, micFallback: { current: boolean }) {
  useEffect(() => {
    const system = source === 'system'
    if (system) micFallback.current = !enabled
    if (!enabled) return

    // Each request owns its own resources, even if permission arrives after Stop.
    let disposed = false
    let stream: MediaStream | undefined
    let ctx: AudioContext | undefined
    let worklet: AudioWorkletNode | undefined

    function release() {
      worklet?.port.close()
      worklet?.disconnect()
      stream?.getTracks().forEach(track => track.stop())
      void ctx?.close().catch(() => {})
      stream = undefined
      worklet = undefined
      ctx = undefined
    }

    function failed(label: string, message: string, warning = false) {
      release()
      if (disposed) return
      if (system) micFallback.current = true
      reportSessionHealth({
        component: source, status: warning ? 'warning' : 'error', label, toastMessage: message,
      })
    }

    async function start() {
      try {
        stream = system
          ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
          : await navigator.mediaDevices.getUserMedia({
              audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
              video: false,
            })
        if (disposed) return release()
        stream.getVideoTracks().forEach(track => track.stop())
        const audio = stream.getAudioTracks()[0]
        if (!audio || audio.readyState === 'ended') {
          return system
            ? failed('No system audio', 'Screen sharing has no audio. Only an active microphone can be transcribed.', true)
            : failed('Mic error', 'No microphone found. Check your audio settings.')
        }
        audio.onended = () => failed(system ? 'System audio stopped' : 'Mic stopped',
          'Audio capture stopped. Check your device or restart the session.')

        ctx = new AudioContext({ sampleRate: 16000 })
        await ctx.resume()
        if (disposed || !ctx) return
        await ctx.audioWorklet.addModule('./audio-worklet-processor.js')
        if (disposed || !ctx || !stream) return

        const input = ctx.createMediaStreamSource(stream)
        worklet = new AudioWorkletNode(ctx, 'audio-capture-processor')
        worklet.port.onmessage = ({ data }) => {
          if (disposed || !stream || data.type !== 'audio') return
          const samples = new Int16Array(data.samples)
          if (!samples.length) return
          // Only fall back to the mic after system capture has definitively failed.
          const effectiveSource = !system && micFallback.current ? 'system' : source
          window.electronAPI?.sendAudioChunk(samples.slice().buffer, data.sampleRate, effectiveSource)
        }
        input.connect(worklet)
        reportSessionHealth({ component: source, status: 'ok' })
      } catch (err) {
        const denied = err instanceof DOMException && err.name === 'NotAllowedError'
        if (system) {
          if (denied) failed('Share cancelled', 'System audio capture was cancelled. Only an active microphone can be transcribed.')
          else failed('System unavailable', 'System audio is unavailable. Only an active microphone can be transcribed.', true)
        } else if (denied) {
          failed('Mic blocked', 'Microphone access was denied. Allow microphone access in system settings and restart the session.')
        } else {
          failed('Mic error', 'Could not access your microphone. Check your device settings and try again.')
        }
      }
    }

    void start()
    return () => {
      disposed = true
      release()
      reportSessionHealth({ component: source, status: 'unknown' })
    }
  }, [source, enabled, micFallback])
}

export default function AudioCapture({ active, micEnabled = true, systemEnabled = true }: Props) {
  const micFallback = useRef(false)
  useAudioSource('system', active && systemEnabled, micFallback)
  useAudioSource('mic', active && micEnabled, micFallback)
  return null
}
