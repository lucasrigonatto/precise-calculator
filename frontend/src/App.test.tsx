import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import type { CalculatorClient } from './api/client.ts'
import App from './App.tsx'

function client(up: boolean): CalculatorClient {
  return {
    health: async () => up,
    calculate: async () => '0',
  }
}

describe('App', () => {
  test('reports when the API is connected', async () => {
    render(<App client={client(true)} />)
    expect(await screen.findByText('API connected')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Exact' })).toBeInTheDocument()
  })

  test('reports when the API cannot be reached', async () => {
    render(<App client={client(false)} />)
    expect(await screen.findByText('API unreachable')).toBeInTheDocument()
  })
})
