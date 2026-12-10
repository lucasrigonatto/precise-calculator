import { describe, expect, test, vi } from 'vitest'
import { ApiError, createClient } from './client.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('calculator client', () => {
  test('posts decimal strings and returns the result', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      jsonResponse({ operation: 'add', a: '0.1', b: '0.2', result: '0.3' }),
    )
    const client = createClient(fetchFn)
    await expect(client.calculate('add', '0.1', '0.2')).resolves.toBe('0.3')

    const [url, init] = fetchFn.mock.calls[0] ?? []
    expect(url).toBe('/api/v1/add')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe('{"a":"0.1","b":"0.2"}')
  })

  test('omits the second operand for square root', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      jsonResponse({ operation: 'sqrt', a: '9', result: '3' }),
    )
    const client = createClient(fetchFn)
    await expect(client.calculate('sqrt', '9')).resolves.toBe('3')
    expect(fetchFn.mock.calls[0]?.[1]?.body).toBe('{"a":"9"}')
  })

  test('surfaces the service error message', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(
        { error: { code: 'division_by_zero', message: 'Cannot divide by zero.' } },
        400,
      ),
    )
    const client = createClient(fetchFn)
    await expect(client.calculate('divide', '1', '0')).rejects.toMatchObject({
      name: 'ApiError',
      code: 'division_by_zero',
      message: 'Cannot divide by zero.',
    } satisfies Partial<ApiError>)
  })

  test('reports a network failure without throwing the raw error', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('offline')
    })
    const client = createClient(fetchFn)
    await expect(client.calculate('add', '1', '2')).rejects.toMatchObject({
      code: 'network',
      message: 'Could not reach the calculator service.',
    })
  })

  test('health follows the status code', async () => {
    const ok = createClient(vi.fn(async () => jsonResponse({ status: 'ok' })))
    const down = createClient(vi.fn(async () => jsonResponse({ status: 'no' }, 500)))
    const offline = createClient(
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    await expect(ok.health()).resolves.toBe(true)
    await expect(down.health()).resolves.toBe(false)
    await expect(offline.health()).resolves.toBe(false)
  })
})
