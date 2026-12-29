import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { apply } from '../index.js'

const MAX_OUTPUT_CHARS = 128 * 1024
const MAX_DRAFT_CHARS = 8000

function createHarness(options = {}) {
  let routeHandler
  let legacyHandler
  const recorded = { llmCalls: 0, streamOptions: undefined, prepareSignal: undefined }
  const selection = options.selection ?? { provider: 'provider-a', model: 'model-a' }
  const streamFactory =
    options.stream ??
    ((streamOptions) =>
      (async function* () {
        assert.ok(streamOptions.signal instanceof AbortSignal)
        yield { type: 'text-delta', index: 0, text: 'ok' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })())

  const ctx = {
    connection: options.legacy
      ? {
          rpc: {
            handle(prefix, handler) {
              legacyHandler = handler
              return () => {}
            },
          },
        }
      : { requestRejection: () => undefined },
    webServer: options.legacy
      ? undefined
      : {
          register(route) {
            routeHandler = route.handler
            return () => {}
          },
        },
    agents: {
      get: (sessionId) =>
        sessionId === 'session-1'
          ? { model: { current: () => selection } }
          : undefined,
    },
    llm: {
      resolveCallConfig: async (config) => ({ ...config }),
      prepareCall: async (base, signal) => {
        recorded.prepareSignal = signal
        return {
          config: { ...base },
          stream(streamOptions) {
            recorded.llmCalls += 1
            recorded.streamOptions = streamOptions
            return streamFactory(streamOptions)
          },
        }
      },
    },
    effect: (fn) => fn(),
    logger: { warn: () => {} },
  }

  return {
    ctx,
    recorded,
    apply: () => apply(ctx),
    getHandler: () => (options.legacy ? legacyHandler : routeHandler),
  }
}

function makeWebRequest() {
  const req = Readable.from([
    Buffer.from(
      JSON.stringify({
        type: 'client-request',
        rpcId: 'rpc-cancel',
        method: 'optimize',
        payload: { sessionId: 'session-1', draft: '你好' },
      })
    ),
  ])
  req.method = 'POST'
  req.url = '/prompt-optimizer/optimize'
  req.headers = { 'content-type': 'application/json' }
  return req
}

function makeWebResponse() {
  const res = new EventEmitter()
  res.status = 0
  res.body = ''
  res.writableEnded = false
  res.destroyed = false
  res.writeHead = (status) => {
    res.status = status
  }
  res.end = (body = '') => {
    res.body = body
    res.writableEnded = true
  }
  return res
}

function deferred() {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function waitingStream(started, aborted) {
  return (streamOptions) =>
    (async function* () {
      yield { type: 'text-delta', index: 0, text: '第一段' }
      started.resolve()
      await new Promise((resolve) => {
        if (streamOptions.signal.aborted) resolve()
        else
          streamOptions.signal.addEventListener(
            'abort',
            () => {
              aborted.resolve()
              resolve()
            },
            { once: true }
          )
      })
      yield { type: 'finish', reason: { kind: 'aborted' } }
    })()
}

test('HTTP route close aborts the upstream model stream and writes no response', async () => {
  const started = deferred()
  const aborted = deferred()
  const harness = createHarness({ stream: waitingStream(started, aborted) })
  await harness.apply()
  const req = makeWebRequest()
  const res = makeWebResponse()
  const pending = harness.getHandler()(req, res)
  await started.promise
  res.emit('close')
  await aborted.promise
  await pending
  assert.equal(harness.recorded.streamOptions.signal.aborted, true)
  assert.equal(res.status, 0)
  assert.equal(res.writableEnded, false)
})

test('legacy connection signal is propagated and returns aborted', async () => {
  const started = deferred()
  const aborted = deferred()
  const harness = createHarness({ legacy: true, stream: waitingStream(started, aborted) })
  await harness.apply()
  const controller = new AbortController()
  const pending = harness.getHandler()(
    'optimize',
    { sessionId: 'session-1', draft: '你好' },
    controller.signal,
    { principal: { kind: 'owner' } }
  )
  await started.promise
  controller.abort()
  await aborted.promise
  const result = await pending
  assert.equal(harness.recorded.streamOptions.signal.aborted, true)
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'aborted')
})

test('an already aborted signal skips the model call', async () => {
  const harness = createHarness({ legacy: true })
  await harness.apply()
  const controller = new AbortController()
  controller.abort()
  const result = await harness.getHandler()(
    'optimize',
    { sessionId: 'session-1', draft: '你好' },
    controller.signal,
    { principal: { kind: 'owner' } }
  )
  assert.equal(result.error.code, 'aborted')
  assert.equal(harness.recorded.llmCalls, 0)
})

test('timeout aborts the stream and maps to a timeout failure', async () => {
  const started = deferred()
  const aborted = deferred()
  const harness = createHarness({ legacy: true, stream: waitingStream(started, aborted) })
  await harness.apply()
  const realSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = (fn, ms, ...args) =>
    realSetTimeout(fn, ms === 90_000 ? 5 : ms, ...args)
  try {
    const result = await harness.getHandler()(
      'optimize',
      { sessionId: 'session-1', draft: '你好' },
      undefined,
      { principal: { kind: 'owner' } }
    )
    assert.equal(harness.recorded.streamOptions.signal.aborted, true)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'timeout')
  } finally {
    globalThis.setTimeout = realSetTimeout
  }
})

test('caps model output and aborts the stream when it exceeds the limit', async () => {
  let aborted = false
  const harness = createHarness({
    legacy: true,
    stream: (streamOptions) =>
      (async function* () {
        streamOptions.signal.addEventListener('abort', () => {
          aborted = true
        })
        yield { type: 'text-delta', index: 0, text: 'a'.repeat(MAX_OUTPUT_CHARS) }
        yield { type: 'text-delta', index: 0, text: 'b' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })(),
  })
  await harness.apply()
  const result = await harness.getHandler()(
    'optimize',
    { sessionId: 'session-1', draft: '你好' },
    undefined,
    { principal: { kind: 'owner' } }
  )
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'output-too-long')
  assert.equal(aborted, true)
  assert.equal(harness.recorded.streamOptions.signal.aborted, true)
})

test('accepts a draft at the exact maximum length', async () => {
  const harness = createHarness({ legacy: true })
  await harness.apply()
  const result = await harness.getHandler()(
    'optimize',
    { sessionId: 'session-1', draft: 'a'.repeat(MAX_DRAFT_CHARS) },
    undefined,
    { principal: { kind: 'owner' } }
  )
  assert.deepEqual(result, { ok: true, value: { prompt: 'ok' } })
})
