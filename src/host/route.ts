import {
  MAX_BODY_BYTES,
  OPTIMIZE_ENDPOINT,
  RPC_PREFIX,
  failure,
} from '../shared/protocol.ts'
import type { OptimizeResult } from '../shared/protocol.ts'
import { isResponseClosed, jsonResponse, readBody } from './http.ts'
import { handleOptimize } from './optimize.ts'
import type {
  ConnectionPeer,
  ConnectionRpcHandler,
  HostContext,
  RequestLike,
  ResponseLike,
} from './types.ts'

function createHandler(
  ctx: HostContext
): (endpoint: string, payload: unknown, signal?: AbortSignal) => Promise<OptimizeResult> {
  return (endpoint, payload, signal) => {
    if (endpoint !== OPTIMIZE_ENDPOINT) {
      return Promise.resolve(failure('unknown-endpoint', '未知的提示词优化操作'))
    }
    return handleOptimize(ctx, payload, signal)
  }
}

export interface RouteAuthOptions {
  requireOwnerPeer?: boolean
}

export function createLegacyHandler(ctx: HostContext): ConnectionRpcHandler {
  const handle = createHandler(ctx)
  return async (endpoint, payload, signal, peer) => {
    if (peer?.principal?.kind !== 'owner') {
      return failure('forbidden', '仅宿主所有者可以优化提示词')
    }
    return handle(endpoint, payload, signal)
  }
}

export function createRouteHandler(
  ctx: HostContext,
  options: RouteAuthOptions = {}
): (req: RequestLike, res: ResponseLike, peer?: ConnectionPeer) => Promise<void> {
  const handle = createHandler(ctx)

  return async (req, res, peer) => {
    const controller = new AbortController()
    const abortRequest = (): void => {
      if (!controller.signal.aborted) controller.abort()
    }
    const onResClose = (): void => {
      if (res.writableEnded !== true) abortRequest()
    }
    const onReqAborted = (): void => abortRequest()

    if (typeof res.on === 'function') res.on('close', onResClose)
    if (typeof req.on === 'function') req.on('aborted', onReqAborted)

    const cleanup = (): void => {
      if (typeof res.off === 'function') res.off('close', onResClose)
      else res.removeListener?.('close', onResClose)
      if (typeof req.off === 'function') req.off('aborted', onReqAborted)
      else req.removeListener?.('aborted', onReqAborted)
    }

    try {
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      const endpoint = url.pathname.startsWith(`${RPC_PREFIX}/`)
        ? url.pathname.slice(RPC_PREFIX.length + 1)
        : ''
      if (endpoint !== OPTIMIZE_ENDPOINT) {
        res.writeHead(404)
        res.end()
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405)
        res.end()
        return
      }
      if (options.requireOwnerPeer === true) {
        if (peer?.principal?.kind !== 'owner') {
          res.writeHead(403)
          res.end('forbidden')
          return
        }
      } else {
        const rejection = ctx.connection.requestRejection?.({ headers: req.headers })
        if (rejection !== undefined) {
          res.writeHead(rejection)
          res.end(rejection === 401 ? 'unauthorized' : 'forbidden')
          return
        }
      }
      const contentType = String(req.headers['content-type'] ?? '')
        .split(';', 1)[0]
        .trim()
        .toLowerCase()
      if (contentType !== 'application/json') {
        res.writeHead(415)
        res.end()
        return
      }

      let raw: string | null
      try {
        raw = await readBody(req, MAX_BODY_BYTES, controller.signal)
      } catch {
        if (!controller.signal.aborted) {
          res.writeHead(400)
          res.end()
        }
        return
      }
      if (raw === null) {
        res.writeHead(413)
        res.end()
        return
      }

      let message: unknown
      try {
        message = JSON.parse(raw)
      } catch {
        res.writeHead(400)
        res.end()
        return
      }

      let rpcId = 'invalid-request'
      let payload: unknown
      if (message && typeof message === 'object') {
        const record = message as { rpcId?: unknown; payload?: unknown }
        if (typeof record.rpcId === 'string') rpcId = record.rpcId
        payload = record.payload
      }

      let result: OptimizeResult
      try {
        result = await handle(endpoint, payload, controller.signal)
      } catch (error) {
        const code =
          typeof (error as { code?: unknown } | undefined)?.code === 'string'
            ? String((error as { code: string }).code)
            : 'internal-error'
        try {
          ctx.logger?.warn(`[prompt-optimizer] unexpected route failure: ${code}`)
        } catch {
          // Logging never affects the RPC result.
        }
        result = failure('internal-error', '提示词优化失败，请稍后重试')
      }

      if (controller.signal.aborted || isResponseClosed(res) || res.writableEnded === true) return
      jsonResponse(res, 200, { type: 'server-response', rpcId, result })
    } finally {
      cleanup()
    }
  }
}

export type { ConnectionPeer }
