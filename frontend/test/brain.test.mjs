// Run with: npm test. No network: fetch is stubbed.
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// Resolve the "@/" alias from vite.config.ts.
registerHooks({
  resolve: (specifier, context, next) =>
    next(
      specifier.startsWith('@/') ? new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href : specifier,
      context
    ),
})
globalThis.window = globalThis
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
const { processCommand } = await import('../src/lib/brain.ts')

const ctx = { system: null, performance: null, history: [], aiEnabled: true }

const stubFetch = ({ aiWorks }) => {
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://en.wikipedia.org/')) {
      return Response.json({
        query: { pages: { 1: { title: 'Black hole', extract: 'A black hole is a region of spacetime.' } } },
      })
    }
    return aiWorks
      ? Response.json({ choices: [{ message: { content: 'A dense object, sir.' } }] })
      : new Response('', { status: 503 })
  }
}

test('answers with a Wikipedia source give a link but do not open a tab', async () => {
  for (const aiWorks of [true, false]) {
    stubFetch({ aiWorks })
    const res = await processCommand('What is a black hole?', ctx)
    assert.equal(res.action, undefined)
    assert.equal(res.url, 'https://en.wikipedia.org/wiki/Black_hole')
  }
})

test('a failed AI call offers a search link but does not open a tab', async () => {
  stubFetch({ aiWorks: false })
  const res = await processCommand('Give me a productivity tip', ctx)
  assert.equal(res.source, 'fallback')
  assert.equal(res.action, undefined)
  assert.match(res.url, /^https:\/\/www\.google\.com\/search/)
})

test('questions that contain a command word do not open a tab', async () => {
  stubFetch({ aiWorks: true })
  for (const q of ['How did Google start?', 'How do I find my IP address?', 'research black holes']) {
    assert.equal((await processCommand(q, ctx)).action, undefined, q)
  }
})

test('explicit commands still open a tab', async () => {
  assert.equal((await processCommand('Open YouTube', ctx)).action, 'open')
  assert.equal((await processCommand('please open github', ctx)).action, 'open')
  assert.equal((await processCommand('search for black holes', ctx)).action, 'search')
})

test('ordinary questions do not trigger a built-in command', async () => {
  stubFetch({ aiWorks: true })
  for (const q of [
    'What is the time complexity of quicksort?',
    'What is a special relativity paradox?',
    'Analyze this poem for me',
    'Help me write a cover letter',
    'How do I start a small amazon business?',
    'start a small amazon business',
    'open dropbox',
    'What is a computer?',
    'What is battery acid?',
    'Is covid-19 dangerous?',
    'What happened in 2019-2020?',
    'Find the bug in this code',
    'Tell me an interesting story about Rome',
    'What time is it in Tokyo?',
  ]) {
    const res = await processCommand(q, ctx)
    assert.equal(res.source, 'ai', q)
    assert.equal(res.action, undefined, q)
  }
})

test('sites open by exact name or full address', async () => {
  for (const [typed, url] of [
    ['open netflix', 'https://www.netflix.com'],
    ['Open the YouTube website', 'https://www.youtube.com'],
    ['open x', 'https://x.com'],
    ['go to stack overflow', 'https://stackoverflow.com'],
    ['open example.com', 'https://example.com'],
    ['open youtube.com', 'https://www.youtube.com'],
    ['Hey Jarvis, could you open GitHub please', 'https://github.com'],
  ]) {
    const res = await processCommand(typed, ctx)
    assert.equal(res.action, 'open', typed)
    assert.equal(res.url, url, typed)
  }
})

test('built-in commands still work in their usual wordings', async () => {
  for (const [typed, reply] of [
    ['Good morning, Jarvis', /at your service/],
    ['Hey Jarvis', /at your service/],
    ['Who are you?', /Pollinations AI/],
    ["What's the time?", /It is currently/],
    ['What time is it?', /It is currently/],
    ["what is today's date", /Today is/],
    ['What day is it today?', /Today is/],
    ['Analyze my system', /Diagnostics complete/],
    ['run diagnostics', /Diagnostics complete/],
    ['What are my specs?', /Diagnostics complete/],
    ["How's my performance?", /60 frames per second/],
    ['How much battery do I have left?', /Battery at 80 percent/],
    ['What is 24 * 18?', /432/],
    ['what is 5 plus 5', /10/],
    ['thanks jarvis', /pleasure/],
    ['help', /open websites/],
  ]) {
    const res = await processCommand(typed, deviceCtx)
    assert.equal(res.source, 'tool', typed)
    assert.match(res.text, reply, typed)
  }
  assert.equal((await processCommand('Tell me a joke', ctx)).source, 'tool')
})

const deviceCtx = {
  ...ctx,
  system: {
    platform: 'TestOS',
    browser: 'TestBrowser',
    cpuCores: 8,
    gpu: { renderer: 'TestGPU' },
    screen: { width: 100, height: 100, pixelRatio: 1 },
    connection: { available: false },
    battery: { supported: true, level: 0.8, charging: true },
    jarvisIndex: 1,
  },
  performance: { fps: 60, msPerFrame: 16.7, memorySupported: false },
}

const sentToAi = async (question, context) => {
  const calls = []
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://en.wikipedia.org/')) return Response.json({})
    calls.push({ url: String(url), init })
    return Response.json({ choices: [{ message: { content: 'Indeed, sir.' } }] })
  }
  await processCommand(question, context)
  assert.equal(calls.length, 1)
  return calls[0].init.body
}

test('device details reach the AI only when the question is about the device', async () => {
  const report = await processCommand('Analyze my system', deviceCtx)
  const context = { ...deviceCtx, history: [{ role: 'assistant', content: report.text, device: report.device }] }

  const general = await sentToAi('Why is the sky blue?', context)
  assert.doesNotMatch(general, /TestOS|TestGPU|TestBrowser|80%|FPS/)

  const aboutDevice = await sentToAi('Can my laptop run big games?', context)
  assert.match(aboutDevice, /TestGPU/)
  assert.doesNotMatch(aboutDevice, /"device"/)
})

test('a failed AI call never puts the message in a web address', async () => {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push([String(url), init?.method])
    return new Response('', { status: 503 })
  }
  await processCommand('Give me a productivity tip', ctx)
  assert.deepEqual(calls, [['https://text.pollinations.ai/openai', 'POST']])
})

test('microphone problems have a message, silence does not', async () => {
  const { speechErrorMessage } = await import('../src/lib/speechError.ts')
  assert.match(speechErrorMessage('not-allowed'), /blocked/)
  assert.match(speechErrorMessage('audio-capture'), /No microphone/)
  assert.match(speechErrorMessage('something-new'), /Try again/)
  assert.equal(speechErrorMessage('no-speech'), null)
  assert.equal(speechErrorMessage('aborted'), null)
})
