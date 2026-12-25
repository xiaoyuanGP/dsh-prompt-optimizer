/**
 * Host half of dsh-prompt-optimizer.
 *
 * Route: POST /prompt-optimizer/optimize
 * Body: { type: 'client-request', rpcId, method: 'optimize', payload: { sessionId, draft } }
 *
 * The selected model of the target conversation is resolved at call time so the
 * draft is optimized by the same main agent model the user is chatting with.
 */

import { PLUGIN_NAME, RPC_PREFIX } from '../shared/protocol.ts'
import { createLegacyHandler, createRouteHandler } from './route.ts'
import type { HostContext } from './types.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = PLUGIN_NAME
/** Services required before this plugin may start. */
export const inject = ['connection', 'webServer', 'agents', 'llm']

export async function apply(ctx: HostContext): Promise<void> {
  if (typeof ctx.connection.requestRejection !== 'function') {
    // Legacy Connection RPC registration without WebServer route access.
    ctx.connection.rpc?.handle?.(RPC_PREFIX, createLegacyHandler(ctx))
    return
  }

  const routeHandler = createRouteHandler(ctx)
  const register = (): unknown =>
    ctx.webServer.register({ kind: 'prefix', path: RPC_PREFIX, handler: routeHandler })
  if (typeof ctx.effect === 'function') {
    ctx.effect(register, 'prompt-optimizer.route')
  } else {
    register()
  }
}
