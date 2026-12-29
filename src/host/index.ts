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
  const webServer = ctx.webServer
  if (webServer && typeof webServer.register === 'function') {
    const legacyAuth = typeof ctx.connection.requestRejection === 'function'
    const routeHandler = createRouteHandler(ctx, { requireOwnerPeer: !legacyAuth })
    const register = (): unknown =>
      webServer.register(
        legacyAuth
          ? { kind: 'prefix', path: RPC_PREFIX, handler: routeHandler }
          : { kind: 'prefix', path: RPC_PREFIX, auth: 'required', handler: routeHandler }
      )
    if (typeof ctx.effect === 'function') {
      ctx.effect(register, 'prompt-optimizer.route')
    } else {
      register()
    }
    return
  }

  const rpc = ctx.connection.rpc
  const handle = rpc?.handle
  if (typeof handle === 'function') {
    const register = (): unknown => handle.call(rpc, RPC_PREFIX, createLegacyHandler(ctx))
    if (typeof ctx.effect === 'function') {
      ctx.effect(register, 'prompt-optimizer.rpc')
    } else {
      register()
    }
  }
}
