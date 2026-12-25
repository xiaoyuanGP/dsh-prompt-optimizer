import {
  CLIENT_MODULE_ID,
  PLUGIN_NAME,
  RPC_PREFIX,
  SLOT_NAME,
} from '../shared/protocol.ts'
import { createPromptOptimizer } from './component.ts'
import { createHttpRpc } from './rpc.ts'
import { ensureStyles } from './styles.ts'
import type {
  ClientContext,
  ClientPlugin,
  ConnectionLike,
  PortalFunction,
  ReactLike,
  ReactNode,
  RequireModule,
} from './types.ts'

export function createPlugin(requireModule: RequireModule): ClientPlugin {
  const React = requireModule('react') as ReactLike
  let createPortal: ((node: ReactNode, container: Element) => ReactNode) | null = null
  let portalResolved = false
  let callRpc = createHttpRpc()

  const portalIntoBody: PortalFunction = (node) => {
    if (typeof document === 'undefined' || !document.body) return node
    if (!portalResolved) {
      portalResolved = true
      try {
        const ReactDOM = requireModule('react-dom') as {
          createPortal?: (child: ReactNode, container: Element) => ReactNode
        }
        createPortal =
          ReactDOM && typeof ReactDOM.createPortal === 'function' ? ReactDOM.createPortal : null
      } catch {
        createPortal = null
      }
    }
    return createPortal ? createPortal(node, document.body) : node
  }

  const PromptOptimizer = createPromptOptimizer(React, {
    callRpc: (endpoint, payload, signal) => callRpc(endpoint, payload, signal),
    portalIntoBody,
  })

  return {
    inject: ['slots'],
    apply(ctx: ClientContext) {
      ensureStyles(typeof document === 'undefined' ? undefined : document)
      const connection = ctx.get('connection') as ConnectionLike | undefined
      if (connection && connection.rpc && typeof connection.rpc.call === 'function') {
        const rpc = connection.rpc
        callRpc = (endpoint, payload, signal) =>
          Promise.resolve(rpc.call!(RPC_PREFIX, endpoint, payload, signal))
      }
      ctx.slots.inject(SLOT_NAME, () =>
        ctx.slots.register(
          {
            name: SLOT_NAME,
            id: PLUGIN_NAME,
            order: 100,
            label: '提示词优化',
          },
          PromptOptimizer
        )
      )
    },
  }
}

// Keep the module registration id next to the loader contract.
export { CLIENT_MODULE_ID }
