/** Message format of the Gemini Live WebSocket. Pure functions, tested in test/liveProtocol.test.mjs. */

export interface LiveEvent {
  ready: boolean
  /** 24 kHz mono samples, -1..1 */
  audio: Float32Array<ArrayBuffer>[]
  interrupted: boolean
  turnComplete: boolean
  userText: string
  jarvisText: string
}

interface ServerMessage {
  setupComplete?: object
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: { data?: string } }[] }
    interrupted?: boolean
    turnComplete?: boolean
    inputTranscription?: { text?: string }
    outputTranscription?: { text?: string }
  }
}

export function encodeMicChunk(pcm16: Uint8Array): string {
  let binary = ''
  for (const byte of pcm16) binary += String.fromCharCode(byte)
  return JSON.stringify({
    realtimeInput: { audio: { data: btoa(binary), mimeType: 'audio/pcm;rate=16000' } },
  })
}

function decodePcm16(base64: string): Float32Array<ArrayBuffer> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const samples = new Float32Array(bytes.length >> 1)
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768
  return samples
}

/** Gemini sends its JSON in binary frames, so both frame types are accepted. */
export function parseServerMessage(data: string | ArrayBuffer): LiveEvent {
  const text = typeof data === 'string' ? data : new TextDecoder().decode(data)
  const msg = JSON.parse(text) as ServerMessage
  const content = msg.serverContent
  return {
    ready: Boolean(msg.setupComplete),
    audio: (content?.modelTurn?.parts ?? []).flatMap((p) =>
      p.inlineData?.data ? [decodePcm16(p.inlineData.data)] : []
    ),
    interrupted: Boolean(content?.interrupted),
    turnComplete: Boolean(content?.turnComplete),
    userText: content?.inputTranscription?.text ?? '',
    jarvisText: content?.outputTranscription?.text ?? '',
  }
}
