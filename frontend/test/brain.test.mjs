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
