/**
 * Host half of dsh-prompt-optimizer.
 *
 * Route: POST /prompt-optimizer/optimize
 * Body: { type: 'client-request', rpcId, method: 'optimize', payload: { sessionId, draft } }
 *
 * The selected model of the target conversation is resolved at call time so the
 * draft is optimized by the same main agent model the user is chatting with.
 */

/** Cordis plugin name used by loader diagnostics. */
export const name = 'prompt-optimizer'
/** Services required before this plugin may start. */
export const inject = ['connection', 'webServer', 'agents', 'llm']

/** Route prefix owned by this plugin (the Client half posts under it). */
const RPC_PREFIX = '/prompt-optimizer'
const MAX_DRAFT_CHARS = 8000
const MAX_OUTPUT_TOKENS = 4096
const MAX_BODY_BYTES = 64 * 1024
const CALL_TIMEOUT_MS = 90_000

const SYSTEM_PROMPT = `You are a prompt optimization engine. Rewrite the user's draft so an AI assistant can understand the user's true intent more accurately and complete it more reliably.

Rules:
- Preserve the draft's original language; if the draft mixes languages, keep that mix.
- Preserve every explicit fact, requirement, constraint, name, number, date, path, URL, code snippet, command, file name, and formatting intent. Never invent missing facts, requirements, tools, data, or context.
- Do not answer or execute the draft; only rewrite it as a prompt.
- Clarify vague wording, remove filler and repetition, and organize the request into clear, direct, well-structured instructions. Add structure only when it genuinely improves understanding; keep casual or very short prompts natural and concise.
- If a critical detail is truly ambiguous, state the ambiguity as a brief point to confirm instead of guessing a concrete value. Never fabricate an answer.
- Stay proportional to the draft: do not add unrelated sections, examples, boilerplate, or a role the user did not ask for.
- Output only the optimized prompt text. Do not add explanations, labels, quotes, or Markdown code fences around it.`

function getService(ctx, serviceName) {
  if (typeof ctx.get === 'function') {
    const value = ctx.get(serviceName)
    if (value !== undefined) return value
  }
  return ctx[serviceName]
}

function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

function logWarn(ctx, message) {
  try {
    const logger = ctx.logger
    if (logger && typeof logger.warn === 'function') logger.warn(message)
  } catch {
    // Logging never affects the RPC result.
  }
}

/** Strip a single wrapping fence or a leading label the model was told not to add. */
function cleanOptimizedText(value) {
  let out = typeof value === 'string' ? value.trim() : ''
  if (!out) return ''
  const fenced = /^```[^\n]*\r?\n([\s\S]*?)\r?\n```$/.exec(out)
  if (fenced) out = fenced[1].trim()
  out = out.replace(/^(?:优化后的?提示词|优化结果|优化后的提示词如下|Optimized prompt(?: below)?)\s*[:：]\s*/i, '')
  return out.trim()
}

/** Buffer a node:http request body with a hard byte limit; null means too large. */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      if (tooLarge) return
      total += chunk.length
      if (total > limit) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })
    req.on('end', () => resolve(tooLarge ? null : Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function jsonResponse(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

async function optimizeDraft(ctx, sessionId, draft) {
  const agents = getService(ctx, 'agents')
  const llm = getService(ctx, 'llm')
  if (!agents || typeof agents.get !== 'function') return failure('service-unavailable', '智能体服务尚未就绪，请稍后重试')
  if (!llm || typeof llm.resolveCallConfig !== 'function' || typeof llm.prepareCall !== 'function') {
    return failure('service-unavailable', '模型服务尚未就绪，请稍后重试')
  }

  let agent
  try {
    agent = agents.get(sessionId)
  } catch {
    agent = undefined
  }
  if (!agent) return failure('session-not-found', '当前会话尚未就绪，请重新打开会话后再试')

  let selection
  try {
    selection = agent.model?.current?.()
  } catch {
    selection = undefined
  }
  const provider = typeof selection?.provider === 'string' ? selection.provider : ''
  const model = typeof selection?.model === 'string' ? selection.model : ''
  if (!provider || !model) return failure('model-unavailable', '当前会话尚未选择模型，请先在输入框选择模型')

  const callConfig = { provider, model, maxTokens: MAX_OUTPUT_TOKENS }
  if (typeof selection.reasoningEffort === 'string' && selection.reasoningEffort) {
    callConfig.reasoningEffort = selection.reasoningEffort
  }

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, CALL_TIMEOUT_MS)
  if (typeof timer.unref === 'function') timer.unref()

  try {
    const base = await llm.resolveCallConfig(callConfig, controller.signal)
    const prepared = await llm.prepareCall(base, controller.signal)
    let text = ''
    let finishReason
    const stream = prepared.stream({
      ...prepared.config,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [{ type: 'text', text: draft }] }],
      signal: controller.signal,
    })
    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        text += chunk.text
      } else if (chunk?.type === 'finish') {
        finishReason = chunk.reason
      }
    }
    if (timedOut) return failure('timeout', '优化超时，请稍后重试')
    const kind = finishReason?.kind
    if (kind === 'aborted') return failure('aborted', '优化已取消')
    if (kind === 'max-tokens') return failure('max-tokens', '优化结果被截断，请缩短提示词后重试')
    if (kind === 'error') {
      const code = finishReason?.failure?.code
      logWarn(ctx, `[prompt-optimizer] model error: ${typeof code === 'string' ? code : 'unknown'}`)
      return failure('model-error', '模型调用失败，请检查当前会话所选模型后重试')
    }
    if (kind !== 'stop') return failure('model-error', '模型未正常完成优化，请重试')
    const prompt = cleanOptimizedText(text)
    if (!prompt) return failure('empty-result', '模型没有返回可用的优化结果，请重试')
    return { ok: true, value: { prompt } }
  } catch (error) {
    if (timedOut) return failure('timeout', '优化超时，请稍后重试')
    if (error?.name === 'AbortError' || controller.signal.aborted) return failure('aborted', '优化已取消')
    const code = typeof error?.code === 'string' ? error.code : typeof error?.name === 'string' ? error.name : 'error'
    logWarn(ctx, `[prompt-optimizer] optimization failed: ${code}`)
    return failure('model-error', '模型调用失败，请检查当前会话所选模型后重试')
  } finally {
    clearTimeout(timer)
  }
}

async function handleOptimize(ctx, payload) {
  if (!payload || typeof payload !== 'object') return failure('invalid-request', '请求参数无效')
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
  if (!sessionId || sessionId.length > 256) return failure('invalid-session', '会话标识无效')
  if (typeof payload.draft !== 'string') return failure('invalid-draft', '提示词内容无效')
  const draft = payload.draft.trim()
  if (!draft) return failure('empty-draft', '请先输入要优化的提示词')
  if (draft.length > MAX_DRAFT_CHARS) {
    return failure('draft-too-long', `提示词过长，请控制在 ${MAX_DRAFT_CHARS} 字符以内`)
  }
  return optimizeDraft(ctx, sessionId, draft)
}

export async function apply(ctx) {
  const handle = (endpoint, payload) => {
    if (endpoint !== 'optimize') return failure('unknown-endpoint', '未知的提示词优化操作')
    return handleOptimize(ctx, payload)
  }

  if (typeof ctx.connection.requestRejection !== 'function') {
    // Legacy Connection RPC registration without WebServer route access.
    ctx.connection.rpc.handle(RPC_PREFIX, async (endpoint, payload, _signal, peer) => {
      if (peer?.principal?.kind !== 'owner') return failure('forbidden', '仅宿主所有者可以优化提示词')
      return handle(endpoint, payload)
    })
    return
  }

  const routeHandler = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    const endpoint = url.pathname.startsWith(`${RPC_PREFIX}/`) ? url.pathname.slice(RPC_PREFIX.length + 1) : ''
    if (endpoint !== 'optimize') {
      res.writeHead(404)
      res.end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405)
      res.end()
      return
    }
    const rejection = ctx.connection.requestRejection({ headers: req.headers })
    if (rejection !== undefined) {
      res.writeHead(rejection)
      res.end(rejection === 401 ? 'unauthorized' : 'forbidden')
      return
    }
    const contentType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase()
    if (contentType !== 'application/json') {
      res.writeHead(415)
      res.end()
      return
    }
    let raw
    try {
      raw = await readBody(req, MAX_BODY_BYTES)
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    if (raw === null) {
      res.writeHead(413)
      res.end()
      return
    }
    let message
    try {
      message = JSON.parse(raw)
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const rpcId = typeof message?.rpcId === 'string' ? message.rpcId : 'invalid-request'
    let result
    try {
      result = await handle(endpoint, message?.payload)
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'internal-error'
      logWarn(ctx, `[prompt-optimizer] unexpected route failure: ${code}`)
      result = failure('internal-error', '提示词优化失败，请稍后重试')
    }
    jsonResponse(res, 200, { type: 'server-response', rpcId, result })
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: RPC_PREFIX, handler: routeHandler }),
    'prompt-optimizer.route'
  )
}
