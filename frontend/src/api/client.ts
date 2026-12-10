export type OperationName =
  | 'add'
  | 'subtract'
  | 'multiply'
  | 'divide'
  | 'power'
  | 'sqrt'
  | 'percent'

export class ApiError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

export interface CalculatorClient {
  calculate(operation: OperationName, a: string, b?: string): Promise<string>
  health(): Promise<boolean>
}

export function createClient(fetchFn: typeof fetch = fetch): CalculatorClient {
  return {
    async health() {
      try {
        const response = await fetchFn('/api/v1/health', {
          headers: { Accept: 'application/json' },
        })
        return response.ok
      } catch {
        return false
      }
    },

    async calculate(operation, a, b) {
      let response: Response
      try {
        response = await fetchFn(`/api/v1/${operation}`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(b === undefined ? { a } : { a, b }),
        })
      } catch {
        throw new ApiError('network', 'Could not reach the calculator service.')
      }

      const text = await response.text()
      const payload = parseJSON(text)
      if (!response.ok) {
        throw new ApiError(
          readCode(payload) ?? 'request_failed',
          readMessage(payload) ?? 'The calculator service rejected this operation.',
        )
      }
      const result = readResult(payload)
      if (result === null) {
        throw new ApiError(
          'bad_response',
          'The calculator service returned an unreadable response.',
        )
      }
      return result
    },
  }
}

function parseJSON(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readResult(payload: unknown): string | null {
  if (!isRecord(payload) || typeof payload.result !== 'string' || payload.result === '') {
    return null
  }
  return payload.result
}

function readMessage(payload: unknown): string | null {
  if (!isRecord(payload) || !isRecord(payload.error) || typeof payload.error.message !== 'string') {
    return null
  }
  return payload.error.message
}

function readCode(payload: unknown): string | null {
  if (!isRecord(payload) || !isRecord(payload.error) || typeof payload.error.code !== 'string') {
    return null
  }
  return payload.error.code
}
