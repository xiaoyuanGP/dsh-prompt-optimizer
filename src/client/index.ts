import { CLIENT_MODULE_ID } from '../shared/protocol.ts'
import { createPlugin } from './plugin.ts'
import type { RequireModule } from './types.ts'

declare global {
  interface Window {
    __ModuleLoader__: {
      load(registration: {
        id: string
        factory(requireModule: RequireModule): unknown
      }): void
    }
  }
}

window.__ModuleLoader__.load({
  id: CLIENT_MODULE_ID,
  factory(requireModule) {
    return createPlugin(requireModule)
  },
})
