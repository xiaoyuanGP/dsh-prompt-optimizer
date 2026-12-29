import type { OptimizeResult } from '../shared/protocol.ts'

export interface LoggerLike {
  warn(message: string): void
}

export interface ModelSelection {
  provider?: unknown
  model?: unknown
  reasoningEffort?: unknown
}

export interface AgentLike {
  model?: {
    current?: () => ModelSelection | undefined
  }
}

export interface AgentsService {
  get(sessionId: string): AgentLike | undefined
}

export interface FinishReason {
  kind?: string
  failure?: { code?: unknown }
}

export interface StreamChunk {
  type?: string
  text?: unknown
  reason?: FinishReason
}

export interface CallConfig {
  provider: string
  model: string
  maxTokens: number
  reasoningEffort?: string
}

export interface StreamOptions {
  system: string
  messages: Array<{ role: 'user'; content: Array<{ type: 'text'; text: string }> }>
  signal: AbortSignal
  [key: string]: unknown
}

export interface PreparedCall {
  config: Record<string, unknown>
  stream(options: StreamOptions): AsyncIterable<StreamChunk>
}

export interface LlmService {
  resolveCallConfig(config: CallConfig, signal: AbortSignal): Promise<Record<string, unknown>>
  prepareCall(base: Record<string, unknown>, signal: AbortSignal): Promise<PreparedCall>
}

export interface RequestLike {
  method?: string
  url?: string
  headers: Record<string, string | string[] | undefined>
  on(event: string, listener: (...args: any[]) => void): unknown
  removeListener?(event: string, listener: (...args: any[]) => void): unknown
  off?(event: string, listener: (...args: any[]) => void): unknown
}

export interface ResponseLike {
  writeHead(status: number, headers?: Record<string, string | number>): unknown
  end(body?: string): unknown
  on?(event: string, listener: (...args: any[]) => void): unknown
  off?(event: string, listener: (...args: any[]) => void): unknown
  removeListener?(event: string, listener: (...args: any[]) => void): unknown
  writableEnded?: boolean
  destroyed?: boolean
}

export interface ConnectionPeer {
  principal?: { kind?: string }
}

export type ConnectionRpcHandler = (
  endpoint: string,
  payload: unknown,
  signal?: AbortSignal,
  peer?: ConnectionPeer
) => Promise<OptimizeResult>

export interface ConnectionService {
  requestRejection?: (req: {
    headers: Record<string, string | string[] | undefined>
  }) => number | undefined
  rpc?: {
    handle?: (prefix: string, handler: ConnectionRpcHandler) => unknown
  }
}

export interface WebServerService {
  register(route: {
    kind: 'prefix'
    path: string
    auth?: 'required'
    handler: (req: RequestLike, res: ResponseLike, peer?: ConnectionPeer) => Promise<void>
  }): unknown
}

export interface HostContext {
  connection: ConnectionService
  webServer: WebServerService
  agents?: AgentsService
  llm?: LlmService
  logger?: LoggerLike
  get?: (name: string) => unknown
  effect?: (fn: () => unknown, label?: string) => unknown
  [key: string]: unknown
}
