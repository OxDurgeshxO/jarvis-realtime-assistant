// Run with: npm test   (Node 22.18+ strips the TypeScript types itself)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeMicChunk, parseServerMessage } from '../src/lib/liveProtocol.ts'

const pcm = Buffer.from(Int16Array.from([0, 16384, -32768]).buffer)

test('mic chunk is base64 PCM at 16 kHz', () => {
  const { audio } = JSON.parse(encodeMicChunk(new Uint8Array(pcm))).realtimeInput
  assert.equal(audio.mimeType, 'audio/pcm;rate=16000')
  assert.deepEqual(Buffer.from(audio.data, 'base64'), pcm)
})

test('binary frame with audio and captions is decoded', () => {
  const json = JSON.stringify({
    serverContent: {
      modelTurn: { parts: [{ text: 'ignored' }, { inlineData: { data: pcm.toString('base64') } }] },
      outputTranscription: { text: 'Hello, sir.' },
      turnComplete: true,
    },
  })
  const event = parseServerMessage(new TextEncoder().encode(json).buffer)
  assert.deepEqual([...event.audio[0]], [0, 0.5, -1])
  assert.equal(event.jarvisText, 'Hello, sir.')
  assert.equal(event.turnComplete, true)
  assert.equal(event.ready, false)
})

test('setupComplete, interruption and unknown messages', () => {
  assert.equal(parseServerMessage('{"setupComplete":{}}').ready, true)
  assert.equal(parseServerMessage('{"serverContent":{"interrupted":true}}').interrupted, true)
  assert.deepEqual(parseServerMessage('{"usageMetadata":{}}').audio, [])
})
