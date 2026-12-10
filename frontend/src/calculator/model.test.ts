import { describe, expect, test } from 'vitest'
import {
  canonicalize,
  initialState,
  reduce,
  type Action,
  type State,
} from './model.ts'

function apply(actions: Action[], start: State = initialState): State {
  return actions.reduce((state, action) => reduce(state, action).state, start)
}

function effectOf(actions: Action[], start: State = initialState) {
  let state = start
  let last = reduce(state, actions[0])
  actions.slice(0, -1).forEach((action) => {
    state = reduce(state, action).state
  })
  last = reduce(state, actions[actions.length - 1])
  return last
}

describe('canonicalize', () => {
  test('strips decoration and keeps the value', () => {
    expect(canonicalize(' 01.50 ')).toBe('1.5')
    expect(canonicalize('-0')).toBe('0')
    expect(canonicalize('-.5')).toBe('-0.5')
    expect(canonicalize('0.')).toBe('0')
    expect(canonicalize(',5')).toBe('0.5')
    expect(canonicalize('1.5E+2')).toBe('1.5e+2')
    expect(canonicalize('-')).toBeNull()
    expect(canonicalize('1.2.3')).toBeNull()
  })
})

describe('entry editing', () => {
  test('builds a number and ignores a second decimal point', () => {
    const state = apply([
      { type: 'digit', digit: '0' },
      { type: 'decimal' },
      { type: 'digit', digit: '1' },
      { type: 'decimal' },
      { type: 'digit', digit: '0' },
    ])
    expect(state.display).toBe('0.10')
  })

  test('replaces a result instead of appending to it', () => {
    const shown = apply([
      { type: 'resolved', result: '42', resume: { kind: 'replace-value', label: '6 × 7' } },
      { type: 'digit', digit: '3' },
    ])
    expect(shown.display).toBe('3')
  })

  test('toggles the sign, including zero', () => {
    expect(apply([{ type: 'sign' }]).display).toBe('-0')
    expect(
      apply([
        { type: 'digit', digit: '8' },
        { type: 'sign' },
        { type: 'sign' },
      ]).display,
    ).toBe('8')
  })

  test('backspace removes the entry and ignores a finished result', () => {
    expect(
      apply([
        { type: 'digit', digit: '1' },
        { type: 'digit', digit: '2' },
        { type: 'backspace' },
      ]).display,
    ).toBe('1')
    const finished = apply([
      { type: 'resolved', result: '9', resume: { kind: 'equals', label: '4 + 5' } },
      { type: 'backspace' },
    ])
    expect(finished.display).toBe('9')
  })

  test('all clear keeps the tape', () => {
    const state = apply([
      { type: 'resolved', result: '3', resume: { kind: 'replace-value', label: '1 + 2' } },
      { type: 'digit', digit: '8' },
      { type: 'clear' },
    ])
    expect(state.display).toBe('0')
    expect(state.history).toEqual([{ label: '1 + 2', result: '3' }])
  })
})

describe('operations', () => {
  test('2 + 3 = asks the API once', () => {
    const { state, effect } = effectOf([
      { type: 'digit', digit: '2' },
      { type: 'operator', operator: 'add' },
      { type: 'digit', digit: '3' },
      { type: 'equals' },
    ])
    expect(effect).toEqual({
      kind: 'call',
      operation: 'add',
      a: '2',
      b: '3',
      resume: { kind: 'equals', label: '2 + 3' },
    })
    expect(state.display).toBe('3')
  })

  test('a second operator chains instead of being ignored', () => {
    const { effect } = effectOf([
      { type: 'digit', digit: '2' },
      { type: 'operator', operator: 'add' },
      { type: 'digit', digit: '3' },
      { type: 'operator', operator: 'multiply' },
    ])
    expect(effect).toMatchObject({
      kind: 'call',
      operation: 'add',
      a: '2',
      b: '3',
      resume: { kind: 'chain', next: 'multiply', label: '2 + 3' },
    })
  })

  test('pressing an operator twice replaces it', () => {
    const state = apply([
      { type: 'digit', digit: '2' },
      { type: 'operator', operator: 'add' },
      { type: 'operator', operator: 'subtract' },
    ])
    expect(state.pending).toBe('subtract')
    expect(state.expression).toBe('2 −')
    expect(state.accumulator).toBe('2')
  })

  test('2 + = repeats the left operand', () => {
    const { effect } = effectOf([
      { type: 'digit', digit: '2' },
      { type: 'operator', operator: 'add' },
      { type: 'equals' },
    ])
    expect(effect).toMatchObject({ kind: 'call', operation: 'add', a: '2', b: '2' })
  })

  test('equals with nothing pending does nothing', () => {
    const { effect, state } = effectOf([{ type: 'digit', digit: '4' }, { type: 'equals' }])
    expect(effect.kind).toBe('none')
    expect(state.display).toBe('4')
  })

  test('a resolved chain arms the next operator', () => {
    const entered = apply([
      { type: 'digit', digit: '2' },
      { type: 'operator', operator: 'add' },
      { type: 'digit', digit: '3' },
    ])
    const chained = reduce(entered, {
      type: 'resolved',
      result: '5',
      resume: { kind: 'chain', label: '2 + 3', next: 'multiply' },
    }).state
    expect(chained.display).toBe('5')
    expect(chained.pending).toBe('multiply')
    expect(chained.accumulator).toBe('5')
    expect(chained.expression).toBe('5 ×')
    expect(chained.history).toEqual([{ label: '2 + 3', result: '5' }])
  })
})

describe('percent and square root', () => {
  test('percent after addition is that percent of the left operand', () => {
    const { effect } = effectOf([
      { type: 'digit', digit: '2' },
      { type: 'digit', digit: '0' },
      { type: 'digit', digit: '0' },
      { type: 'operator', operator: 'add' },
      { type: 'digit', digit: '1' },
      { type: 'digit', digit: '0' },
      { type: 'percent' },
    ])
    expect(effect).toEqual({
      kind: 'call',
      operation: 'percent',
      a: '200',
      b: '10',
      resume: { kind: 'replace-entry', label: '10% of 200' },
    })
  })

  test('percent alone divides by 100', () => {
    const { effect } = effectOf([
      { type: 'digit', digit: '5' },
      { type: 'digit', digit: '0' },
      { type: 'percent' },
    ])
    expect(effect).toMatchObject({
      kind: 'call',
      operation: 'divide',
      a: '50',
      b: '100',
      resume: { kind: 'replace-value' },
    })
  })

  test('percent after multiply converts only the right-hand entry', () => {
    const { effect } = effectOf([
      { type: 'digit', digit: '2' },
      { type: 'digit', digit: '0' },
      { type: 'digit', digit: '0' },
      { type: 'operator', operator: 'multiply' },
      { type: 'digit', digit: '1' },
      { type: 'digit', digit: '0' },
      { type: 'percent' },
    ])
    expect(effect).toMatchObject({
      operation: 'divide',
      a: '10',
      b: '100',
      resume: { kind: 'replace-entry' },
    })
  })

  test('square root of a fresh entry replaces the value', () => {
    const { effect } = effectOf([{ type: 'digit', digit: '9' }, { type: 'sqrt' }])
    expect(effect).toMatchObject({
      operation: 'sqrt',
      a: '9',
      resume: { kind: 'replace-value', label: '√(9)' },
    })
  })

  test('square root of a typed right-hand side keeps the operator', () => {
    const { effect } = effectOf([
      { type: 'digit', digit: '9' },
      { type: 'operator', operator: 'add' },
      { type: 'digit', digit: '1' },
      { type: 'digit', digit: '6' },
      { type: 'sqrt' },
    ])
    expect(effect).toMatchObject({
      operation: 'sqrt',
      a: '16',
      resume: { kind: 'replace-entry' },
    })
  })
})

describe('failures', () => {
  test('an API error clears the armed operation and a digit starts over', () => {
    const failed = apply([
      { type: 'digit', digit: '5' },
      { type: 'operator', operator: 'divide' },
      { type: 'failed', message: 'Cannot divide by zero.' },
    ])
    expect(failed.error).toBe('Cannot divide by zero.')
    expect(failed.pending).toBeNull()
    expect(failed.display).toBe('5')

    const next = apply([{ type: 'digit', digit: '7' }], failed)
    expect(next.error).toBeNull()
    expect(next.display).toBe('7')
    expect(next.history).toEqual(failed.history)
  })

  test('operators are ignored while an error is showing', () => {
    const failed = apply([{ type: 'failed', message: 'Cannot divide by zero.' }])
    const next = reduce(failed, { type: 'operator', operator: 'add' })
    expect(next.effect.kind).toBe('none')
    expect(next.state.error).toBe('Cannot divide by zero.')
  })
})
