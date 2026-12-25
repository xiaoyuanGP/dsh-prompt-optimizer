import {
  CALL_TIMEOUT_MS,
  MAX_OUTPUT_CHARS,
  MAX_OUTPUT_TOKENS,
  failure,
  validateOptimizePayload,
} from '../shared/protocol.ts'
import type { OptimizeResult } from '../shared/protocol.ts'
import { cleanOptimizedText, SYSTEM_PROMPT } from './prompt.ts'
import type {
  AgentsService,
  FinishReason,
  HostContext,
  LlmService,
  ModelSelection,
} from './types.ts'

function getService<T>(ctx: HostContext, serviceName: string): T | undefined {
  if (typeof ctx.get === 'function') {
    const value = ctx.get(serviceName) as T | undefined
    if (value !== undefined) return value
  }
  return ctx[serviceName] as T | undefined
}

function logWarn(ctx: HostContext, message: string): void {
  try {
    const logger = ctx.logger
    if (logger && typeof logger.warn === 'function') logger.warn(message)
  } catch {
    // Logging never affects the RPC result.
  }
}

function isAbortSignal(value: unknown): value is AbortSignal {
  if (!value || typeof value !== 'object') return false
  const signal = value as AbortSignal
  return (
    typeof signal.aborted === 'boolean' &&
    typeof signal.addEventListener === 'function' &&
    typeof signal.removeEventListener === 'function'
  )
}

export async function optimizeDraft(
  ctx: HostContext,
  sessionId: string,
  draft: string,
  externalSignal?: AbortSignal
): Promise<OptimizeResult> {
  const ext = isAbortSignal(externalSignal) ? externalSignal : undefined
  if (ext?.aborted) return failure('aborted', '优化已取消')

  const agents = getService<AgentsService>(ctx, 'agents')
  const llm = getService<LlmService>(ctx, 'llm')
  if (!agents || typeof agents.get !== 'function') {
    return failure('service-unavailable', '智能体服务尚未就绪，请稍后重试')
  }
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

  let selection: ModelSelection | undefined
  try {
    selection = agent.model?.current?.()
  } catch {
    selection = undefined
  }
  const provider = typeof selection?.provider === 'string' ? selection.provider : ''
  const model = typeof selection?.model === 'string' ? selection.model : ''
  if (!provider || !model) {
    return failure('model-unavailable', '当前会话尚未选择模型，请先在输入框选择模型')
  }

  const callConfig: {
    provider: string
    model: string
    maxTokens: number
    reasoningEffort?: string
  } = { provider, model, maxTokens: MAX_OUTPUT_TOKENS }
  if (typeof selection?.reasoningEffort === 'string' && selection.reasoningEffort) {
    callConfig.reasoningEffort = selection.reasoningEffort
  }

  const controller = new AbortController()
  let timedOut = false
  let outputTooLong = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, CALL_TIMEOUT_MS)
  if (typeof timer.unref === 'function') timer.unref()

  const abortFromExternal = (): void => {
    controller.abort()
  }
  if (ext) {
    if (ext.aborted) controller.abort()
    else ext.addEventListener('abort', abortFromExternal, { once: true })
  }

  const abortedResult = (): OptimizeResult =>
    timedOut
      ? failure('timeout', '优化超时，请稍后重试')
      : failure('aborted', '优化已取消')

  try {
    const base = await llm.resolveCallConfig(callConfig, controller.signal)
    if (controller.signal.aborted) return abortedResult()
    const prepared = await llm.prepareCall(base, controller.signal)
    if (controller.signal.aborted) return abortedResult()

    let text = ''
    let finishReason: FinishReason | undefined
    const stream = prepared.stream({
      ...prepared.config,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [{ type: 'text', text: draft }] }],
      signal: controller.signal,
    })
    for await (const chunk of stream) {
      if (controller.signal.aborted) break
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        if (text.length + chunk.text.length > MAX_OUTPUT_CHARS) {
          outputTooLong = true
          controller.abort()
          break
        }
        text += chunk.text
      } else if (chunk?.type === 'finish') {
        finishReason = chunk.reason
      }
    }

    if (outputTooLong) {
      return failure('output-too-long', '优化结果过长，请缩短提示词后重试')
    }
    if (timedOut) return failure('timeout', '优化超时，请稍后重试')
    if (ext?.aborted || controller.signal.aborted) return failure('aborted', '优化已取消')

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
    if (outputTooLong) {
      return failure('output-too-long', '优化结果过长，请缩短提示词后重试')
    }
    if (timedOut) return failure('timeout', '优化超时，请稍后重试')
    if (
      ext?.aborted ||
      controller.signal.aborted ||
      (error as { name?: unknown } | undefined)?.name === 'AbortError'
    ) {
      return failure('aborted', '优化已取消')
    }
    const record = error as { code?: unknown; name?: unknown } | undefined
    const code =
      typeof record?.code === 'string'
        ? record.code
        : typeof record?.name === 'string'
          ? record.name
          : 'error'
    logWarn(ctx, `[prompt-optimizer] optimization failed: ${code}`)
    return failure('model-error', '模型调用失败，请检查当前会话所选模型后重试')
  } finally {
    clearTimeout(timer)
    ext?.removeEventListener?.('abort', abortFromExternal)
  }
}

export async function handleOptimize(
  ctx: HostContext,
  payload: unknown,
  signal?: AbortSignal
): Promise<OptimizeResult> {
  const validation = validateOptimizePayload(payload)
  if (!validation.ok) return validation
  return optimizeDraft(ctx, validation.sessionId, validation.draft, signal)
}
