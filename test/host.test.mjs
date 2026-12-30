import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { apply, inject, name } from '../index.js'

function createHarness(options = {}) {
  const recorded = { callConfig: undefined, streamOptions: undefined }
  let rejection
  let routeHandler
  let registeredRoute

  const finish = options.finish ?? { kind: 'stop' }
  const chunks = options.chunks ?? ['优化后的提示词：\n', '请总结报告。']
  const selection = options.selection ?? { provider: 'provider-a', model: 'model-a', reasoningEffort: 'high' }
  const agent = options.noAgent ? undefined : { model: { current: () => selection } }

  const ctx = {
    connection: options.noRequestRejection
      ? { rpc: { handle: () => () => {} } }
      : { requestRejection: () => rejection },
    webServer: {
      register: (route) => {
        registeredRoute = route
        routeHandler = route.handler
        return () => {}
      },
    },
    agents: {
      get: (sessionId) => (sessionId === 'session-1' ? agent : undefined),
    },
    llm: {
      resolveCallConfig: async (config) => {
        recorded.callConfig = config
        return { ...config }
      },
      prepareCall: async (base) => ({
        config: { ...base, temperature: 0.7 },
        stream: (streamOptions) => {
          recorded.streamOptions = streamOptions
          return (async function* () {
            for (const text of chunks) yield { type: 'text-delta', index: 0, text }
            yield { type: 'finish', reason: finish }
          })()
        },
      }),
    },
    effect: (fn) => fn(),
    logger: { warn: () => {} },
  }

  function call(method, url, headers, payload, peer) {
    return new Promise((resolve, reject) => {
      const req = Readable.from([Buffer.from(payload ?? '')])
      req.method = method
      req.url = url
      req.headers = headers
      const result = { status: 0, body: '' }
      const res = {
        writeHead(status) {
          result.status = status
        },
        end(body) {
          result.body = typeof body === 'string' ? body : ''
          resolve(result)
        },
      }
      Promise.resolve(routeHandler(req, res, peer)).catch(reject)
    })
  }

  async function request(payload, extra = {}) {
    const rpcId = 'rpc-1'
    const res = await call(
      'POST',
      '/prompt-optimizer/optimize',
      { 'content-type': 'application/json', ...(extra.headers ?? {}) },
      JSON.stringify({ type: 'client-request', rpcId, method: 'optimize', payload }),
      extra.peer
    )
    let json
    if (res.body) {
      try {
        json = JSON.parse(res.body)
      } catch {
        json = undefined
      }
    }
    return { ...res, json }
  }

  return {
    ctx,
    recorded,
    request,
    call,
    setRejection: (value) => {
      rejection = value
    },
    apply: () => apply(ctx),
    getRouteHandler: () => routeHandler,
    getRegisteredRoute: () => registeredRoute,
  }
}

const optimize = (draft, sessionId = 'session-1') => ({ sessionId, draft })

test('metadata declares host services', () => {
  assert.equal(name, 'prompt-optimizer')
  for (const service of ['connection', 'webServer', 'agents', 'llm']) {
    assert.ok(inject.includes(service))
  }
})

test('declares DSH 0.4.0-rc.2 compatibility range', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.version, '0.1.5')
  assert.match(pkg.engines.dsh, /(?:^|\|\|)\s*>=\s*0\.4\.0-rc\.1\s+<\s*0\.5\.0-0\s*$/)
})

test('optimizes with the model selected for the session and replaces the draft result', async () => {
  const harness = createHarness()
  await harness.apply()
  const res = await harness.request(optimize('  帮我总结这个报告  '))

  assert.equal(res.status, 200)
  assert.equal(res.json.type, 'server-response')
  assert.equal(res.json.rpcId, 'rpc-1')
  assert.deepEqual(res.json.result, { ok: true, value: { prompt: '请总结报告。' } })
  assert.equal(harness.recorded.callConfig.provider, 'provider-a')
  assert.equal(harness.recorded.callConfig.model, 'model-a')
  assert.equal(harness.recorded.callConfig.reasoningEffort, 'high')
  assert.equal(harness.recorded.callConfig.maxTokens, 4096)
  assert.equal(harness.recorded.streamOptions.temperature, 0.7)
  assert.equal(harness.recorded.streamOptions.messages[0].content[0].text, '帮我总结这个报告')
  assert.match(harness.recorded.streamOptions.system, /prompt optimization engine/)
  assert.ok(harness.recorded.streamOptions.signal instanceof AbortSignal)
})

test('strips one wrapping code fence from model output', async () => {
  const harness = createHarness({ chunks: ['```markdown\n', '请解释原因。', '\n```'] })
  await harness.apply()
  const res = await harness.request(optimize('解释一下'))
  assert.deepEqual(res.json.result, { ok: true, value: { prompt: '请解释原因。' } })
})

test('rejects invalid drafts before calling the model', async () => {
  const harness = createHarness()
  await harness.apply()

  const empty = await harness.request(optimize('   '))
  assert.equal(empty.json.result.ok, false)
  assert.equal(empty.json.result.error.code, 'empty-draft')

  const tooLong = await harness.request(optimize('a'.repeat(8001)))
  assert.equal(tooLong.json.result.error.code, 'draft-too-long')

  const badSession = await harness.request({ sessionId: '', draft: 'x' })
  assert.equal(badSession.json.result.error.code, 'invalid-session')
})

test('reports missing agent and missing model selection', async () => {
  const missingAgent = createHarness({ noAgent: true })
  await missingAgent.apply()
  const missing = await missingAgent.request(optimize('你好'))
  assert.equal(missing.json.result.error.code, 'session-not-found')

  const noModel = createHarness({ selection: { provider: '', model: '' } })
  await noModel.apply()
  const noModelRes = await noModel.request(optimize('你好'))
  assert.equal(noModelRes.json.result.error.code, 'model-unavailable')
})

test('maps model termination reasons and empty output to failures', async () => {
  const errored = createHarness({ finish: { kind: 'error', failure: { code: 'UPSTREAM' } } })
  await errored.apply()
  assert.equal((await errored.request(optimize('你好'))).json.result.error.code, 'model-error')

  const truncated = createHarness({ finish: { kind: 'max-tokens' } })
  await truncated.apply()
  assert.equal((await truncated.request(optimize('你好'))).json.result.error.code, 'max-tokens')

  const empty = createHarness({ chunks: ['   '] })
  await empty.apply()
  assert.equal((await empty.request(optimize('你好'))).json.result.error.code, 'empty-result')
})

test('enforces route shape and connection rejection', async () => {
  const harness = createHarness()
  await harness.apply()
  const handler = harness.getRouteHandler()

  const notFound = await harness.call('POST', '/prompt-optimizer/other', { 'content-type': 'application/json' }, '{}')
  assert.equal(notFound.status, 404)

  const method = await harness.call('GET', '/prompt-optimizer/optimize', {}, '')
  assert.equal(method.status, 405)

  const contentType = await harness.call('POST', '/prompt-optimizer/optimize', { 'content-type': 'text/plain' }, '{}')
  assert.equal(contentType.status, 415)

  const invalidJson = await harness.call('POST', '/prompt-optimizer/optimize', { 'content-type': 'application/json' }, '{')
  assert.equal(invalidJson.status, 400)

  const oversized = await harness.call(
    'POST',
    '/prompt-optimizer/optimize',
    { 'content-type': 'application/json' },
    JSON.stringify({ payload: 'x'.repeat(70 * 1024) })
  )
  assert.equal(oversized.status, 413)

  harness.setRejection(401)
  const unauthorized = await harness.call(
    'POST',
    '/prompt-optimizer/optimize',
    { 'content-type': 'application/json' },
    JSON.stringify({})
  )
  assert.equal(unauthorized.status, 401)

  assert.equal(typeof handler, 'function')
})

test('uses authenticated webServer route with owner peer when requestRejection is unavailable', async () => {
  const harness = createHarness({ noRequestRejection: true })
  await harness.apply()

  const route = harness.getRegisteredRoute()
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, '/prompt-optimizer')
  assert.equal(route.auth, 'required')

  const denied = await harness.request(optimize('你好'), { peer: { principal: { kind: 'guest' } } })
  assert.equal(denied.status, 403)

  const missing = await harness.request(optimize('你好'))
  assert.equal(missing.status, 403)

  const allowed = await harness.request(optimize('你好'), { peer: { principal: { kind: 'owner' } } })
  assert.equal(allowed.status, 200)
  assert.deepEqual(allowed.json.result, { ok: true, value: { prompt: '请总结报告。' } })
})

test('uses connection.rpc.handle when webServer route registration is unavailable', async () => {
  const harness = createHarness()
  let registered
  harness.ctx.webServer = undefined
  harness.ctx.connection = {
    rpc: {
      handle: (prefix, handler) => {
        registered = { prefix, handler }
        return () => {}
      },
    },
  }
  await harness.apply()
  assert.equal(registered.prefix, '/prompt-optimizer')
  const denied = await registered.handler('optimize', optimize('你好'), undefined, { principal: { kind: 'guest' } })
  assert.equal(denied.error.code, 'forbidden')
  const unknown = await registered.handler('other', {}, undefined, { principal: { kind: 'owner' } })
  assert.equal(unknown.error.code, 'unknown-endpoint')
})
