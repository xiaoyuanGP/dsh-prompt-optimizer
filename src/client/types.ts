export type ReactNode = unknown

export interface ReactLike {
  createElement(
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ): ReactNode
  useCallback<T extends (...args: any[]) => any>(callback: T, deps: readonly unknown[]): T
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
  useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
  useRef<T>(initialValue: T): { current: T }
  useState<T>(initialState: T | (() => T)): [T, (value: T | ((prev: T) => T)) => void]
}

export interface InputStateLike {
  draft?: string
  draftRev?: unknown
  phase?: string
  occurrences?: unknown[]
}

export interface InputActionsLike {
  setDraft(text: string): void
}

export type InputHook = (selector: (state: InputStateLike) => InputStateLike) => InputStateLike | undefined

export interface SlotProps {
  sessionId?: string
  useInput?: InputHook
  inputActions?: InputActionsLike
}

export interface SlotRegistration {
  name: string
  id: string
  order: number
  label: string
}

export interface ClientSlotService {
  inject(name: string, register: () => unknown): unknown
  register(options: SlotRegistration, component: (props: any) => ReactNode): unknown
}

export interface ClientContext {
  get(name: string): unknown
  slots: ClientSlotService
}

export interface ConnectionLike {
  rpc?: {
    call?: (
      channel: string,
      endpoint: string,
      payload: unknown,
      signal?: AbortSignal
    ) => Promise<unknown>
  }
}

export type CallRpc = (endpoint: string, payload: unknown, signal?: AbortSignal) => Promise<unknown>
export type PortalFunction = (node: ReactNode) => ReactNode
export type RequireModule = (specifier: string) => unknown

export interface ClientPlugin {
  inject: string[]
  apply(ctx: ClientContext): void
}
