import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { ApiError, type CalculatorClient, type OperationName } from '../api/client.ts'
import { Calculator } from './Calculator.tsx'

function fakeCalculate(operation: OperationName, a: string, b?: string): string {
  if (operation === 'divide' && b === '0') {
    throw new ApiError('division_by_zero', 'Cannot divide by zero.')
  }
  if (operation === 'add' && a === '0.1' && b === '0.2') return '0.3'
  if (operation === 'sqrt' && a === '9') return '3'
  if (operation === 'sqrt' && a === '2') return '1.41421356237'
  if (operation === 'divide' && a === '100' && b === '3') return '33.3333333333'
  if (operation === 'percent') return String((Number(a) * Number(b)) / 100)
  const left = Number(a)
  const right = Number(b ?? '0')
  const value = {
    add: left + right,
    subtract: left - right,
    multiply: left * right,
    divide: left / right,
    power: left ** right,
    sqrt: Math.sqrt(left),
  }[operation]
  return String(value)
}

function client(): CalculatorClient {
  return {
    health: async () => true,
    calculate: async (operation, a, b) => fakeCalculate(operation, a, b),
  }
}

async function press(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name }))
}

describe('Calculator', () => {
  test('evaluates 12 + 3 through the API', async () => {
    const user = userEvent.setup()
    render(<Calculator client={client()} />)
    await press(user, '1')
    await press(user, '2')
    await press(user, 'Add')
    await press(user, '3')
    await press(user, 'Equals')
    expect(await screen.findByTestId('display')).toHaveTextContent('15')
    expect(screen.getByTestId('status')).toHaveTextContent('12 + 3 =')
    expect(screen.getByRole('button', { name: /12 \+ 3 equals 15/ })).toBeInTheDocument()
  })

  test('shows the server result for 0.1 + 0.2, not a binary float', async () => {
    const user = userEvent.setup()
    render(<Calculator client={client()} />)
    await user.click(screen.getByRole('button', { name: '0.1 + 0.2' }))
    expect(await screen.findByTestId('display')).toHaveTextContent('0.3')
  })

  test('chains 1 + 2 × 4 as (1 + 2) × 4', async () => {
    const user = userEvent.setup()
    render(<Calculator client={client()} />)
    await press(user, '1')
    await press(user, 'Add')
    await press(user, '2')
    await press(user, 'Multiply')
    await press(user, '4')
    await press(user, 'Equals')
    expect(await screen.findByTestId('display')).toHaveTextContent('12')
  })

  test('shows division by zero and lets the next digit start over', async () => {
    const user = userEvent.setup()
    render(<Calculator client={client()} />)
    await press(user, '8')
    await press(user, 'Divide')
    await press(user, '0')
    await press(user, 'Equals')
    expect(await screen.findByText('Cannot divide by zero.')).toBeInTheDocument()
    await press(user, '4')
    expect(await screen.findByTestId('display')).toHaveTextContent('4')
    expect(screen.queryByText('Cannot divide by zero.')).not.toBeInTheDocument()
  })

  test('accepts the keyboard', async () => {
    const user = userEvent.setup()
    render(<Calculator client={client()} />)
    await user.keyboard('9s')
    expect(await screen.findByTestId('display')).toHaveTextContent('3')
  })

  test('keeps accepting the keyboard after a click', async () => {
    const user = userEvent.setup()
    render(<Calculator client={client()} />)
    await press(user, '1')
    await user.keyboard('2+3{Enter}')
    expect(await screen.findByTestId('display')).toHaveTextContent('15')
  })

  test('200 + 10% equals 220', async () => {
    const user = userEvent.setup()
    render(<Calculator client={client()} />)
    await user.keyboard('200+10%{Enter}')
    expect(await screen.findByTestId('display')).toHaveTextContent('220')
  })
})
