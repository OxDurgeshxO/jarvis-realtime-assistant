import { PcmCaptureController } from './pcmRingBuffer'
import { encodeMicChunk, parseServerMessage } from './liveProtocol'
import type { VoiceStatus } from '../types'

// Public address, not a secret. The proxy itself checks the passphrase.
const PROXY_URL =
  import.meta.env.VITE_LIVE_PROXY_URL || 'https://jarvis-ephemeral-token-proxy.durgeshdsinha.workers.dev'
const PLAYBACK_RATE = 24000

export class WrongPassphraseError extends Error {}

export interface LiveVoiceOptions {
  passphrase: string
  isMuted: () => boolean
  onStatus: (status: VoiceStatus) => void
  onTurn: (userText: string, jarvisText: string) => void
  /** Called once, however the session ends. No error means a normal end. */
  onEnd: (error?: Error) => void
}

async function requestToken(passphrase: string, signal: AbortSignal) {
  const res = await fetch(`${PROXY_URL}/api/token`, {
    method: 'POST',
    headers: { 'X-Jarvis-Key': passphrase },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  })
  if (res.status === 401) throw new WrongPassphraseError('Wrong passphrase.')
  if (res.status === 429) throw new Error('Too many attempts. Wait a minute and try again.')
  if (res.status === 503) throw new Error('Live voice is switched off on the server.')
  if (!res.ok) throw new Error('Could not start live voice.')
  return (await res.json()) as { token: string; model: string; endpoint: string }
}

/** Starts a Gemini Live conversation. Call from a click, so the browser allows audio. Returns stop(). */
export function startLiveVoice(options: LiveVoiceOptions): () => void {
  const { passphrase, isMuted, onStatus, onTurn, onEnd } = options
  const abort = new AbortController()
  const player = new AudioContext({ sampleRate: PLAYBACK_RATE })
  const playing = new Set<AudioBufferSourceNode>()
  let playAt = 0
  let ws: WebSocket | undefined
  let userText = ''
  let jarvisText = ''

  const mic = new PcmCaptureController({
    sampleRate: 16000,
    onChunk: (pcm) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(encodeMicChunk(pcm))
    },
  })

  const flushTurn = () => {
    if (userText.trim() || jarvisText.trim()) onTurn(userText.trim(), jarvisText.trim())
    userText = jarvisText = ''
  }

  const end = (error?: Error) => {
    if (abort.signal.aborted) return
    abort.abort()
    flushTurn()
    mic.stop()
    ws?.close()
    void player.close()
    onEnd(error)
  }

  const play = (samples: Float32Array<ArrayBuffer>) => {
    if (!samples.length || isMuted()) return
    const buffer = player.createBuffer(1, samples.length, PLAYBACK_RATE)
    buffer.copyToChannel(samples, 0)
    const source = player.createBufferSource()
    source.buffer = buffer
    source.connect(player.destination)
    source.onended = () => {
      playing.delete(source)
      if (!playing.size && !abort.signal.aborted) onStatus('listening')
    }
    playAt = Math.max(playAt, player.currentTime)
    source.start(playAt)
    playAt += buffer.duration
    playing.add(source)
    onStatus('speaking')
  }

  const startMic = async () => {
    await mic.start()
    // Stopped while the permission prompt was open: release the microphone again.
    if (abort.signal.aborted) mic.stop()
    else onStatus('listening')
  }

  const connect = async () => {
    onStatus('thinking')
    const { token, model, endpoint } = await requestToken(passphrase, abort.signal)
    if (abort.signal.aborted) return
    ws = new WebSocket(`${endpoint}?access_token=${encodeURIComponent(token)}`)
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => ws?.send(JSON.stringify({ setup: { model } }))
    ws.onclose = (e) => end(e.code === 1000 ? undefined : new Error('The live voice connection closed.'))
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      const event = parseServerMessage(e.data)
      if (event.ready) {
        startMic().catch(() => end(new Error('Could not use the microphone. Check its permission.')))
      }
      if (event.interrupted) {
        playing.forEach((source) => source.stop())
        playAt = 0
      }
      userText += event.userText
      jarvisText += event.jarvisText
      event.audio.forEach(play)
      if (event.turnComplete) flushTurn()
    }
  }

  connect().catch((err: unknown) => end(err instanceof Error ? err : new Error('Could not start live voice.')))
  return () => end()
}
