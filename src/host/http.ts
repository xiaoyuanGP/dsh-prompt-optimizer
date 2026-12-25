import type { RequestLike, ResponseLike } from './types.ts'

function abortError(): Error {
  const error = new Error('request aborted')
  error.name = 'AbortError'
  return error
}

/** Buffer a request body with a hard byte limit; null means too large. */
export function readBody(
  req: RequestLike,
  limit: number,
  signal?: AbortSignal
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }

    const chunks: Buffer[] = []
    let total = 0
    let tooLarge = false
    let settled = false
    let cleanup = (): void => {}

    const finish = (error: Error | null, value?: string | null): void => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve(value ?? null)
    }

    const onData = (chunk: Buffer | string): void => {
      if (tooLarge) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buffer.length
      if (total > limit) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(buffer)
    }
    const onEnd = (): void => {
      finish(null, tooLarge ? null : Buffer.concat(chunks).toString('utf8'))
    }
    const onError = (error: Error): void => finish(error)
    const onAborted = (): void => finish(abortError())
    const onAbort = (): void => finish(abortError())

    cleanup = (): void => {
      signal?.removeEventListener('abort', onAbort)
      req.removeListener?.('data', onData)
      req.removeListener?.('end', onEnd)
      req.removeListener?.('error', onError)
      req.removeListener?.('aborted', onAborted)
    }

    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function jsonResponse(res: ResponseLike, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

export function isResponseClosed(res: ResponseLike): boolean {
  return res.destroyed === true
}
