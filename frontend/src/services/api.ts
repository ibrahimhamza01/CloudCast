export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>

  constructor(
    message: string,
    status: number,
    code: string,
    details: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return requestJson<T>(path, {
    method: 'GET',
    signal,
    headers: { Accept: 'application/json' },
  })
}

export function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return requestJson<T>(path, {
    method: 'POST',
    signal,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function requestJson<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, init)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError('The API could not be reached.', 0, 'network')
  }

  const text = await response.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      throw new ApiError('The API returned a response that is not JSON.', response.status, 'invalid_response')
    }
  }

  if (!response.ok) {
    if (isRecord(body) && Array.isArray(body.problems)) {
      const problems = body.problems.filter((item): item is string => typeof item === 'string')
      throw new ApiError(problems.join(' ') || 'The service is not ready.', response.status, 'not_ready')
    }
    const error = isRecord(body) && isRecord(body.error) ? body.error : null
    const message = error && typeof error.message === 'string' ? error.message : response.statusText
    const code = error && typeof error.code === 'string' ? error.code : 'http_error'
    const details = error && isRecord(error.details) ? error.details : {}
    throw new ApiError(message || 'Request failed.', response.status, code, details)
  }

  return body as T
}
