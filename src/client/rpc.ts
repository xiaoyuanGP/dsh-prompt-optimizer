import { RPC_PREFIX } from '../shared/protocol.ts'
import type { ClientRequestEnvelope, ServerResponseEnvelope } from '../shared/protocol.ts'
import type { CallRpc } from './types.ts'

/** Browser-only fallback transport when the client connection RPC service is absent. */
export function createHttpRpc(): CallRpc {
  return async (endpoint, payload, signal) => {
    const rpcId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const body: ClientRequestEnvelope = {
      type: 'client-request',
      rpcId,
      method: endpoint,
      payload,
    }
    const response = await fetch(`${RPC_PREFIX}/${endpoint}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const parsed: unknown = await response.json()
    const envelope = parsed as Partial<ServerResponseEnvelope> | null | undefined
    if (envelope?.type !== 'server-response' || envelope.rpcId !== rpcId) {
      throw new Error('宿主响应与请求不匹配')
    }
    return envelope.result
  }
}
