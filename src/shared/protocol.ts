/** Shared protocol and limits for the Host and Client halves. */

export const PLUGIN_NAME = 'prompt-optimizer'
export const CLIENT_MODULE_ID = 'dsh-prompt-optimizer'
export const SLOT_NAME = 'conversation.input.right'
export const RPC_PREFIX = '/prompt-optimizer'
export const OPTIMIZE_ENDPOINT = 'optimize'

export const MAX_DRAFT_CHARS = 8000
export const MAX_SESSION_ID_CHARS = 256
export const MAX_OUTPUT_TOKENS = 4096
export const MAX_OUTPUT_CHARS = 128 * 1024
export const MAX_BODY_BYTES = 64 * 1024
export const CALL_TIMEOUT_MS = 90_000
export const DONE_TOAST_MS = 2800

export type ErrorCode =
  | 'invalid-request'
  | 'invalid-session'
  | 'invalid-draft'
  | 'empty-draft'
  | 'draft-too-long'
  | 'unknown-endpoint'
  | 'forbidden'
  | 'internal-error'
  | 'service-unavailable'
  | 'session-not-found'
  | 'model-unavailable'
  | 'timeout'
  | 'aborted'
  | 'max-tokens'
  | 'model-error'
  | 'empty-result'
  | 'output-too-long'

export interface OptimizePayload {
  sessionId: string
  draft: string
}

export interface OptimizeFailure {
  ok: false
  error: {
    code: ErrorCode
    message: string
    details: Record<string, unknown>
  }
}

export interface OptimizeSuccess {
  ok: true
  value: { prompt: string }
}

export type OptimizeResult = OptimizeSuccess | OptimizeFailure

export interface ClientRequestEnvelope {
  type: 'client-request'
  rpcId: string
  method: string
  payload: unknown
}

export interface ServerResponseEnvelope {
  type: 'server-response'
  rpcId: string
  result: OptimizeResult
}

export type OptimizeValidation =
  | { ok: true; sessionId: string; draft: string }
  | OptimizeFailure

export function failure(code: ErrorCode, message: string): OptimizeFailure {
  return { ok: false, error: { code, message, details: {} } }
}

/** Validate and normalize an optimize payload; the error precedence matches the published API. */
export function validateOptimizePayload(payload: unknown): OptimizeValidation {
  if (!payload || typeof payload !== 'object') {
    return failure('invalid-request', '请求参数无效')
  }
  const value = payload as Record<string, unknown>
  const sessionId = typeof value.sessionId === 'string' ? value.sessionId.trim() : ''
  if (!sessionId || sessionId.length > MAX_SESSION_ID_CHARS) {
    return failure('invalid-session', '会话标识无效')
  }
  if (typeof value.draft !== 'string') {
    return failure('invalid-draft', '提示词内容无效')
  }
  const draft = value.draft.trim()
  if (!draft) return failure('empty-draft', '请先输入要优化的提示词')
  if (draft.length > MAX_DRAFT_CHARS) {
    return failure('draft-too-long', `提示词过长，请控制在 ${MAX_DRAFT_CHARS} 字符以内`)
  }
  return { ok: true, sessionId, draft }
}
