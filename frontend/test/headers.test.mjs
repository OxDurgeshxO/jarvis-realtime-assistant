// The content policy must allow every host the code connects to, or the browser blocks chat or voice.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const headers = read('../public/_headers')
const connectSrc = headers.match(/connect-src ([^;]+)/)[1].split(' ')

test('the content policy allows every host the app connects to', () => {
  const sources = [
    ['../src/lib/ai.ts', /AI_ENDPOINT = "(https:\/\/[^/"]+)/],
    ['../src/lib/ai.ts', /"(https:\/\/[^/"]+)\/w\/api\.php/],
    ['../src/lib/liveVoice.ts', /VITE_LIVE_PROXY_URL \|\| '(https:\/\/[^/']+)/],
    ['../../cloudflare-worker/src/index.ts', /"(wss:\/\/[^/"]+)/],
  ]
  for (const [file, pattern] of sources) {
    const host = read(file).match(pattern)?.[1]
    assert.ok(host, `no host found in ${file}`)
    assert.ok(connectSrc.includes(host), `${host} is missing from connect-src`)
  }
})

test('the site itself may use the microphone', () => {
  assert.match(headers, /microphone=\(self\)/)
})
