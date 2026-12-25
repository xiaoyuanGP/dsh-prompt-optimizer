import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOST_PATH = path.join(ROOT, 'index.js')
const CLIENT_PATH = path.join(ROOT, 'client.js')

const SHORT_DRAFT = '帮我总结这个报告'
const LONG_DRAFT = 'a'.repeat(8000)
const MODEL_TEXT = '  请简洁总结这份报告。\n'
const EXPECTED_PROMPT = '请简洁总结这份报告。'
const MAX_BODY_BYTES = 64 * 1024
// Extra RPC metadata keeps the 8000-character draft's JSON body above 8 KiB.
const RPC_ID = `benchmark-${'r'.repeat(512)}`
const WARMUP_PER_SCENARIO = 25

function round(value, digits = 4) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

// Nearest-rank percentile for an ascending, non-empty array.
function percentile(sorted, quantile) {
  return sorted[Math.max(0, Math.ceil(quantile * sorted.length) - 1)]
}

function readMemory() {
  const { rss, heapUsed } = process.memoryUsage()
  return { rss, heapUsed }
}

function callRoute(routeHandler, body) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([body])
    req.method = 'POST'
    req.url = '/prompt-optimizer/optimize'
    req.headers = { 'content-type': 'application/json' }

    const response = { status: 0, body: '' }
    let ended = false
    const res = {
      writeHead(status) {
        response.status = status
      },
      end(chunk) {
        if (ended) return
        ended = true
        if (typeof chunk === 'string') response.body = chunk
        else if (Buffer.isBuffer(chunk)) response.body = chunk.toString('utf8')
        else if (chunk != null) response.body = String(chunk)
        resolve(response)
      },
    }

    try {
      Promise.resolve(routeHandler(req, res)).catch(reject)
    } catch (error) {
      reject(error)
    }
  })
}

function verifyHostResponse(response, rpcId) {
  assert.equal(response.status, 200, 'host route should return HTTP 200')
  const envelope = JSON.parse(response.body)
  assert.equal(envelope.type, 'server-response')
  assert.equal(envelope.rpcId, rpcId)
  assert.equal(envelope.result?.ok, true, 'optimization result should be successful')
  assert.equal(envelope.result?.value?.prompt, EXPECTED_PROMPT, 'optimized prompt should be the cleaned text')
}

async function measureHost() {
  const importStarted = performance.now()
  const hostModule = await import(pathToFileURL(HOST_PATH).href)
  const importMs = performance.now() - importStarted

  assert.equal(hostModule.name, 'prompt-optimizer')
  assert.equal(typeof hostModule.apply, 'function')
  assert.ok(Array.isArray(hostModule.inject))
  for (const service of ['connection', 'webServer', 'agents', 'llm']) {
    assert.ok(hostModule.inject.includes(service), `host metadata should inject ${service}`)
  }

  let registeredRoute
  const selection = {
    provider: 'benchmark-provider',
    model: 'benchmark-model',
    reasoningEffort: 'high',
  }
  const agent = { model: { current: () => selection } }

  const ctx = {
    connection: {
      requestRejection() {
        return undefined
      },
    },
    webServer: {
      register(route) {
        registeredRoute = route
        return () => {}
      },
    },
    agents: {
      get(sessionId) {
        return sessionId === 'session-1' ? agent : undefined
      },
    },
    llm: {
      async resolveCallConfig(config) {
        return { ...config }
      },
      async prepareCall(base) {
        return {
          config: { ...base, temperature: 0.7 },
          stream() {
            return (async function* () {
              yield { type: 'text-delta', index: 0, text: MODEL_TEXT }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
    effect(fn) {
      return fn()
    },
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
    },
  }

  const applyStarted = performance.now()
  await hostModule.apply(ctx)
  const applyMs = performance.now() - applyStarted
  assert.equal(registeredRoute?.path, '/prompt-optimizer')
  const routeHandler = registeredRoute?.handler
  assert.equal(typeof routeHandler, 'function')
  const memoryAfterApply = readMemory()

  const scenarios = [
    { key: 'shortDraft', draft: SHORT_DRAFT, count: 1000 },
    { key: 'longDraft', draft: LONG_DRAFT, count: 500 },
  ].map((scenario) => {
    const json = JSON.stringify({
      type: 'client-request',
      rpcId: RPC_ID,
      method: 'optimize',
      payload: { sessionId: 'session-1', draft: scenario.draft },
    })
    const body = Buffer.from(json, 'utf8')
    const payloadBytes = body.byteLength
    assert.ok(payloadBytes < MAX_BODY_BYTES, `${scenario.key} payload should stay below the body limit`)
    if (scenario.key === 'longDraft') {
      assert.ok(payloadBytes > 8 * 1024, 'longDraft JSON body should exceed 8 KiB')
    }
    return { ...scenario, rpcId: RPC_ID, body, payloadBytes }
  })

  const sendAndVerify = async (scenario) => {
    const response = await callRoute(routeHandler, scenario.body)
    verifyHostResponse(response, scenario.rpcId)
  }

  for (let i = 0; i < WARMUP_PER_SCENARIO; i += 1) {
    for (const scenario of scenarios) await sendAndVerify(scenario)
  }

  const results = {}
  for (const scenario of scenarios) {
    const latencies = new Array(scenario.count)
    const totalStarted = performance.now()
    for (let i = 0; i < scenario.count; i += 1) {
      const requestStarted = performance.now()
      const response = await callRoute(routeHandler, scenario.body)
      latencies[i] = performance.now() - requestStarted
      verifyHostResponse(response, scenario.rpcId)
    }
    const totalMs = performance.now() - totalStarted
    const sorted = latencies.slice().sort((a, b) => a - b)
    results[scenario.key] = {
      draftChars: scenario.draft.length,
      payloadBytes: scenario.payloadBytes,
      count: scenario.count,
      totalMs: round(totalMs, 3),
      reqPerSec: round(scenario.count / (totalMs / 1000), 3),
      p50: round(percentile(sorted, 0.5), 4),
      p95: round(percentile(sorted, 0.95), 4),
      p99: round(percentile(sorted, 0.99), 4),
      max: round(sorted[sorted.length - 1], 4),
    }
  }

  return {
    importMs: round(importMs, 4),
    applyMs: round(applyMs, 4),
    ...memoryAfterApply,
    warmupPerScenario: WARMUP_PER_SCENARIO,
    scenarios: results,
  }
}

function restoreGlobal(key, descriptor) {
  if (descriptor) Object.defineProperty(globalThis, key, descriptor)
  else delete globalThis[key]
}

async function measureClient() {
  const source = readFileSync(CLIENT_PATH)
  const rawBytes = source.byteLength
  const gzipBytes = gzipSync(source).byteLength

  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')

  let registration
  const styles = new Map()
  const appended = []

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      __ModuleLoader__: {
        load(value) {
          registration = value
        },
      },
    },
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      body: {},
      getElementById(id) {
        return styles.get(id) ?? null
      },
      createElement(tag) {
        return {
          tag,
          id: '',
          textContent: '',
          attrs: {},
          setAttribute(name, value) {
            this.attrs[name] = value
          },
        }
      },
      head: {
        appendChild(element) {
          styles.set(element.id, element)
          appended.push(element)
        },
      },
    },
  })

  try {
    const started = performance.now()
    const cacheBust = `${Date.now()}-${Math.random().toString(16).slice(2)}`
    await import(`${pathToFileURL(CLIENT_PATH).href}?benchmark=${cacheBust}`)

    assert.equal(registration?.id, 'dsh-prompt-optimizer')
    assert.equal(typeof registration.factory, 'function')

    const react = {
      createElement() {},
      useCallback(fn) {
        return fn
      },
      useEffect() {},
      useLayoutEffect() {},
      useRef(value) {
        return { current: value }
      },
      useState(value) {
        return [value, () => {}]
      },
    }
    const reactDom = {
      createPortal(node, container) {
        return { node, container }
      },
    }
    const plugin = registration.factory((specifier) => {
      if (specifier === 'react') return react
      if (specifier === 'react-dom') return reactDom
      throw new Error(`unexpected require: ${specifier}`)
    })
    assert.ok(Array.isArray(plugin?.inject) && plugin.inject.includes('slots'))
    assert.equal(typeof plugin?.apply, 'function')

    let injectedSlot
    let slotEntry
    let slotComponent
    const ctx = {
      get(name) {
        if (name !== 'connection') return undefined
        return {
          rpc: {
            call() {
              throw new Error('unexpected RPC call during client apply')
            },
          },
        }
      },
      slots: {
        inject(name, callback) {
          injectedSlot = name
          return callback()
        },
        register(entry, component) {
          slotEntry = entry
          slotComponent = component
          return () => {}
        },
      },
      effect(fn) {
        return fn()
      },
      logger: { warn() {} },
    }

    await plugin.apply(ctx)
    const loadAndApplyMs = performance.now() - started

    assert.equal(injectedSlot, 'conversation.input.right')
    assert.equal(slotEntry?.name, 'conversation.input.right')
    assert.equal(slotEntry?.id, 'prompt-optimizer')
    assert.equal(slotEntry?.order, 100)
    assert.equal(typeof slotComponent, 'function')
    assert.equal(appended.length, 1, 'client should inject exactly one style element')
    assert.equal(appended[0]?.id, 'dsh-prompt-optimizer-style')
    assert.match(appended[0]?.textContent ?? '', /\.dsh-po-btn/)

    const { rss, heapUsed } = process.memoryUsage()
    return {
      rawBytes,
      gzipBytes,
      loadAndApplyMs: round(loadAndApplyMs, 4),
      rss,
      heapUsed,
    }
  } finally {
    restoreGlobal('window', previousWindow)
    restoreGlobal('document', previousDocument)
  }
}

async function main() {
  const cpus = os.cpus()
  const environment = {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpuModel: cpus[0]?.model ?? 'unknown',
    totalMemoryBytes: os.totalmem(),
    timestamp: new Date().toISOString(),
  }
  const host = await measureHost()
  const client = await measureClient()
  return { ok: true, environment, host, client }
}

try {
  const report = await main()
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
} catch (error) {
  process.stderr.write(`${error?.stack ?? String(error)}\n`)
  const failure = {
    ok: false,
    error: {
      name: error?.name ?? 'Error',
      message: error?.message ?? String(error),
    },
  }
  process.stdout.write(`${JSON.stringify(failure, null, 2)}\n`)
  process.exitCode = 1
}
