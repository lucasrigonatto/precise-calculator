/**
 * Immediate-execution calculator.
 *
 * Digits only edit the entry on screen. Every arithmetic operation is
 * returned as an effect so the UI can ask the API. There is no precedence:
 * 1 + 2 × 3 runs the addition when × is pressed, because that is the moment
 * the first operation was committed.
 */

export const maxEntryDigits = 32

export type BinaryOp = 'add' | 'subtract' | 'multiply' | 'divide' | 'power'

export type OperationName = BinaryOp | 'sqrt' | 'percent'

export const operatorSymbol: Record<BinaryOp, string> = {
  add: '+',
  subtract: '−',
  multiply: '×',
  divide: '÷',
  power: '^',
}

export type HistoryEntry = {
  label: string
  result: string
}

export type State = {
  display: string
  accumulator: string | null
  pending: BinaryOp | null
  replace: boolean
  expression: string
  caption: string
  error: string | null
  history: HistoryEntry[]
}

export const initialState: State = {
  display: '0',
  accumulator: null,
  pending: null,
  replace: true,
  expression: '',
  caption: '',
  error: null,
  history: [],
}

export type Resume =
  | { kind: 'equals'; label: string }
  | { kind: 'chain'; label: string; next: BinaryOp }
  | { kind: 'replace-entry'; label: string }
  | { kind: 'replace-value'; label: string }
  | { kind: 'replace-accumulator'; label: string }

export type Effect =
  | { kind: 'none' }
  | {
      kind: 'call'
      operation: OperationName
      a: string
      b?: string
      resume: Resume
    }

export type Action =
  | { type: 'digit'; digit: string }
  | { type: 'decimal' }
  | { type: 'sign' }
  | { type: 'backspace' }
  | { type: 'clear' }
  | { type: 'operator'; operator: BinaryOp }
  | { type: 'equals' }
  | { type: 'sqrt' }
  | { type: 'percent' }
  | { type: 'recall'; value: string }
  | { type: 'clearHistory' }
  | { type: 'resolved'; result: string; resume: Resume }
  | { type: 'failed'; message: string }

export type Reduction = {
  state: State
  effect: Effect
}

const plainNumber = /^-?(?:\d+\.?\d*|\.\d+)$/
const scientificNumber = /^-?\d+(?:\.\d+)?e[+-]?\d+$/i

/** Canonical decimal string, or null when the entry is not a number yet. */
export function canonicalize(input: string): string | null {
  const trimmed = input.trim()
  if (scientificNumber.test(trimmed)) {
    return trimmed.replace('E', 'e')
  }
  const normalized = trimmed.replace(',', '.')
  if (!plainNumber.test(normalized)) return null

  let body = normalized
  let negative = false
  if (body.startsWith('-')) {
    negative = true
    body = body.slice(1)
  }
  if (body.startsWith('.')) body = `0${body}`
  if (body.endsWith('.')) body = body.slice(0, -1)
  if (body === '') return null

  const [intRaw, fracRaw] = body.split('.')
  const intPart = intRaw.replace(/^0+(?=\d)/, '') || '0'
  const fracPart = fracRaw?.replace(/0+$/, '')
  const out = fracPart ? `${intPart}.${fracPart}` : intPart
  if (out === '0') return '0'
  return negative ? `-${out}` : out
}

export function pretty(value: string): string {
  return canonicalize(value) ?? value
}

function local(state: State): Reduction {
  return { state, effect: { kind: 'none' } }
}

function remote(
  state: State,
  call: {
    operation: OperationName
    a: string
    b?: string
    resume: Resume
  },
): Reduction {
  return { state, effect: { kind: 'call', ...call } }
}

function significantDigits(display: string): number {
  return display.replace('-', '').replace('.', '').length
}

function withDigit(display: string, digit: string, replace: boolean): string | null {
  if (!/^[0-9]$/.test(digit)) return null
  if (replace) return digit
  if (display === '0') return digit
  if (display === '-0') return `-${digit}`
  if (significantDigits(display) >= maxEntryDigits) return null
  return display + digit
}

function toggleSign(display: string): string {
  if (display.startsWith('-')) {
    const next = display.slice(1)
    return next === '' ? '0' : next
  }
  if (display === '0') return '-0'
  return `-${display}`
}

function remember(history: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  const next = [...history, entry]
  return next.length > 20 ? next.slice(-20) : next
}

function binaryLabel(op: BinaryOp, a: string, b: string): string {
  return `${pretty(a)} ${operatorSymbol[op]} ${pretty(b)}`
}

function needNumber(state: State): Reduction {
  return local({ ...state, error: 'Enter a number first.' })
}

export function reduce(state: State, action: Action): Reduction {
  if (
    state.error &&
    action.type !== 'clear' &&
    action.type !== 'clearHistory' &&
    action.type !== 'recall' &&
    action.type !== 'resolved' &&
    action.type !== 'failed'
  ) {
    if (action.type === 'digit' || action.type === 'decimal') {
      state = { ...initialState, history: state.history }
    } else {
      return local(state)
    }
  }

  switch (action.type) {
    case 'digit': {
      const starting = state.replace
      const display = withDigit(state.display, action.digit, state.replace)
      if (display === null) return local(state)
      return local({
        ...state,
        display,
        replace: false,
        caption: starting ? '' : state.caption,
        expression: state.pending ? state.expression : '',
        error: null,
      })
    }
    case 'decimal': {
      if (state.replace) {
        return local({
          ...state,
          display: '0.',
          replace: false,
          caption: '',
          expression: state.pending ? state.expression : '',
          error: null,
        })
      }
      if (state.display.includes('.')) return local(state)
      return local({ ...state, display: `${state.display}.`, error: null })
    }
    case 'sign': {
      const display = toggleSign(state.display)
      if (state.replace && state.pending) {
        const accumulator = canonicalize(display)
        if (!accumulator) return local(state)
        return local({
          ...state,
          display,
          accumulator,
          expression: `${pretty(accumulator)} ${operatorSymbol[state.pending]}`,
        })
      }
      return local({ ...state, display })
    }
    case 'backspace': {
      if (state.replace) return local(state)
      let next = state.display.slice(0, -1)
      if (next === '' || next === '-') next = '0'
      return local({ ...state, display: next, replace: next === '0' })
    }
    case 'clear':
      return local({ ...initialState, history: state.history })
    case 'clearHistory':
      return local({ ...state, history: [] })
    case 'recall': {
      const value = canonicalize(action.value)
      if (!value) return local(state)
      return local({
        ...initialState,
        display: value,
        replace: true,
        history: state.history,
        caption: 'From the tape',
      })
    }
    case 'operator': {
      if (state.pending && state.accumulator && !state.replace) {
        const b = canonicalize(state.display)
        if (!b) return needNumber(state)
        return remote(state, {
          operation: state.pending,
          a: state.accumulator,
          b,
          resume: {
            kind: 'chain',
            label: binaryLabel(state.pending, state.accumulator, b),
            next: action.operator,
          },
        })
      }
      const a = canonicalize(state.display)
      if (!a) return needNumber(state)
      return local({
        ...state,
        accumulator: a,
        pending: action.operator,
        replace: true,
        expression: `${pretty(a)} ${operatorSymbol[action.operator]}`,
        error: null,
      })
    }
    case 'equals': {
      if (!state.pending || !state.accumulator) return local(state)
      const raw = state.replace ? state.accumulator : state.display
      const b = canonicalize(raw)
      if (!b) return needNumber(state)
      return remote(state, {
        operation: state.pending,
        a: state.accumulator,
        b,
        resume: {
          kind: 'equals',
          label: binaryLabel(state.pending, state.accumulator, b),
        },
      })
    }
    case 'sqrt': {
      const a = canonicalize(state.display)
      if (!a) return needNumber(state)
      const label = `√(${pretty(a)})`
      if (state.pending && state.accumulator && !state.replace) {
        return remote(state, {
          operation: 'sqrt',
          a,
          resume: { kind: 'replace-entry', label },
        })
      }
      if (state.pending && state.replace) {
        return remote(state, {
          operation: 'sqrt',
          a,
          resume: { kind: 'replace-accumulator', label },
        })
      }
      return remote(state, {
        operation: 'sqrt',
        a,
        resume: { kind: 'replace-value', label },
      })
    }
    case 'percent': {
      const hasRight = Boolean(state.pending && state.accumulator && !state.replace)
      if (
        (state.pending === 'add' || state.pending === 'subtract') &&
        hasRight &&
        state.accumulator
      ) {
        const rate = canonicalize(state.display)
        if (!rate) return needNumber(state)
        return remote(state, {
          operation: 'percent',
          a: state.accumulator,
          b: rate,
          resume: {
            kind: 'replace-entry',
            label: `${pretty(rate)}% of ${pretty(state.accumulator)}`,
          },
        })
      }
      const current = canonicalize(state.display)
      if (!current) return needNumber(state)
      const label = `${pretty(current)}%`
      if (!state.pending) {
        return remote(state, {
          operation: 'divide',
          a: current,
          b: '100',
          resume: { kind: 'replace-value', label },
        })
      }
      if (state.replace) {
        return remote(state, {
          operation: 'divide',
          a: current,
          b: '100',
          resume: { kind: 'replace-accumulator', label },
        })
      }
      return remote(state, {
        operation: 'divide',
        a: current,
        b: '100',
        resume: { kind: 'replace-entry', label },
      })
    }
    case 'resolved':
      return applyResult(state, action.result, action.resume)
    case 'failed':
      return local({
        ...state,
        error: action.message,
        pending: null,
        accumulator: null,
        expression: '',
        replace: true,
      })
    default: {
      const exhaustive: never = action
      return exhaustive
    }
  }
}

function applyResult(state: State, result: string, resume: Resume): Reduction {
  const history = remember(state.history, { label: resume.label, result })
  switch (resume.kind) {
    case 'equals':
      return local({
        ...initialState,
        display: result,
        replace: true,
        caption: `${resume.label} =`,
        history,
      })
    case 'chain':
      return local({
        ...state,
        display: result,
        accumulator: result,
        pending: resume.next,
        replace: true,
        expression: `${pretty(result)} ${operatorSymbol[resume.next]}`,
        caption: `${resume.label} =`,
        error: null,
        history,
      })
    case 'replace-entry':
      return local({
        ...state,
        display: result,
        replace: false,
        error: null,
        expression:
          state.pending && state.accumulator
            ? `${pretty(state.accumulator)} ${operatorSymbol[state.pending]} ${pretty(result)}`
            : state.expression,
        caption: resume.label,
        history,
      })
    case 'replace-value':
      return local({
        ...initialState,
        display: result,
        replace: true,
        caption: `${resume.label} =`,
        history,
      })
    case 'replace-accumulator':
      return local({
        ...state,
        display: result,
        accumulator: result,
        replace: true,
        error: null,
        expression: state.pending ? `${pretty(result)} ${operatorSymbol[state.pending]}` : '',
        caption: `${resume.label} =`,
        history,
      })
    default: {
      const exhaustive: never = resume
      return exhaustive
    }
  }
}
