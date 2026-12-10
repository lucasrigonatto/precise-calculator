import { useEffect, useRef, useState } from 'react'
import { ApiError, type CalculatorClient } from '../api/client.ts'
import { demos } from '../calculator/demos.ts'
import {
  initialState,
  operatorSymbol,
  reduce,
  type Action,
  type BinaryOp,
} from '../calculator/model.ts'

type Tone = 'digit' | 'fn' | 'op' | 'eq' | 'danger'

type KeyDef = {
  label: string
  aria: string
  tone: Tone
  span?: 2
  action: Action
  armed?: BinaryOp
}

const keys: KeyDef[] = [
  { label: 'AC', aria: 'All clear', tone: 'danger', action: { type: 'clear' } },
  { label: '⌫', aria: 'Backspace', tone: 'fn', action: { type: 'backspace' } },
  { label: '%', aria: 'Percent', tone: 'fn', action: { type: 'percent' } },
  {
    label: '÷',
    aria: 'Divide',
    tone: 'op',
    action: { type: 'operator', operator: 'divide' },
    armed: 'divide',
  },
  { label: '7', aria: '7', tone: 'digit', action: { type: 'digit', digit: '7' } },
  { label: '8', aria: '8', tone: 'digit', action: { type: 'digit', digit: '8' } },
  { label: '9', aria: '9', tone: 'digit', action: { type: 'digit', digit: '9' } },
  {
    label: '×',
    aria: 'Multiply',
    tone: 'op',
    action: { type: 'operator', operator: 'multiply' },
    armed: 'multiply',
  },
  { label: '4', aria: '4', tone: 'digit', action: { type: 'digit', digit: '4' } },
  { label: '5', aria: '5', tone: 'digit', action: { type: 'digit', digit: '5' } },
  { label: '6', aria: '6', tone: 'digit', action: { type: 'digit', digit: '6' } },
  {
    label: '−',
    aria: 'Subtract',
    tone: 'op',
    action: { type: 'operator', operator: 'subtract' },
    armed: 'subtract',
  },
  { label: '1', aria: '1', tone: 'digit', action: { type: 'digit', digit: '1' } },
  { label: '2', aria: '2', tone: 'digit', action: { type: 'digit', digit: '2' } },
  { label: '3', aria: '3', tone: 'digit', action: { type: 'digit', digit: '3' } },
  {
    label: '+',
    aria: 'Add',
    tone: 'op',
    action: { type: 'operator', operator: 'add' },
    armed: 'add',
  },
  { label: '√', aria: 'Square root', tone: 'fn', action: { type: 'sqrt' } },
  {
    label: 'xʸ',
    aria: 'Power',
    tone: 'op',
    action: { type: 'operator', operator: 'power' },
    armed: 'power',
  },
  { label: '±', aria: 'Change sign', tone: 'fn', action: { type: 'sign' } },
  { label: '.', aria: 'Decimal point', tone: 'digit', action: { type: 'decimal' } },
  { label: '0', aria: '0', tone: 'digit', span: 2, action: { type: 'digit', digit: '0' } },
  { label: '=', aria: 'Equals', tone: 'eq', span: 2, action: { type: 'equals' } },
]

function actionFromKeyboard(key: string): Action | null {
  if (/^[0-9]$/.test(key)) return { type: 'digit', digit: key }
  if (key === '.' || key === ',') return { type: 'decimal' }
  if (key === 'Enter' || key === '=') return { type: 'equals' }
  if (key === '+') return { type: 'operator', operator: 'add' }
  if (key === '-') return { type: 'operator', operator: 'subtract' }
  if (key === '*' || key === 'x' || key === 'X') return { type: 'operator', operator: 'multiply' }
  if (key === '/') return { type: 'operator', operator: 'divide' }
  if (key === '^') return { type: 'operator', operator: 'power' }
  if (key === '%') return { type: 'percent' }
  if (key === 'Backspace') return { type: 'backspace' }
  if (key === 'Escape') return { type: 'clear' }
  if (key === 's' || key === 'S') return { type: 'sqrt' }
  return null
}

export function Calculator({ client }: { client: CalculatorClient }) {
  const [state, setState] = useState(initialState)
  const [busy, setBusy] = useState(false)
  const stateRef = useRef(state)
  const queueRef = useRef<Action[]>([])
  const pumpingRef = useRef(false)
  const drainRef = useRef<Promise<void> | null>(null)
  const clientRef = useRef(client)
  const pushRef = useRef<(action: Action) => Promise<void>>(async () => {})

  function pump(): Promise<void> {
    if (pumpingRef.current) return drainRef.current ?? Promise.resolve()
    pumpingRef.current = true
    const job = drain()
    drainRef.current = job
    return job
  }

  async function drain(): Promise<void> {
    try {
      while (queueRef.current.length > 0) {
        const next = queueRef.current.shift()
        if (!next) break
        const reduction = reduce(stateRef.current, next)
        if (reduction.effect.kind === 'none') {
          stateRef.current = reduction.state
          setState(reduction.state)
          continue
        }
        setBusy(true)
        try {
          const value = await clientRef.current.calculate(
            reduction.effect.operation,
            reduction.effect.a,
            reduction.effect.b,
          )
          const applied = reduce(stateRef.current, {
            type: 'resolved',
            result: value,
            resume: reduction.effect.resume,
          })
          stateRef.current = applied.state
          setState(applied.state)
        } catch (error: unknown) {
          const message =
            error instanceof ApiError ? error.message : 'Could not reach the calculator service.'
          const applied = reduce(stateRef.current, { type: 'failed', message })
          stateRef.current = applied.state
          setState(applied.state)
        } finally {
          setBusy(false)
        }
      }
    } finally {
      pumpingRef.current = false
      drainRef.current = null
      if (queueRef.current.length > 0) pump()
    }
  }

  function push(action: Action): Promise<void> {
    queueRef.current.push(action)
    return pump()
  }

  useEffect(() => {
    stateRef.current = state
    clientRef.current = client
    pushRef.current = push
  })

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('button, a, input, textarea')) return
      const action = actionFromKeyboard(event.key)
      if (!action) return
      event.preventDefault()
      void pushRef.current(action)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  function press(event: { currentTarget: HTMLButtonElement }, action: Action) {
    event.currentTarget.blur()
    void push(action)
  }

  const status = state.error ?? (state.expression || state.caption || 'Ready')
  const size = state.display.length > 18 ? 'sm' : state.display.length > 12 ? 'md' : 'lg'

  return (
    <div className="stage">
      <section className="device" aria-label="Calculator">
        <div className="lcd">
          <div className="lcd-meta">
            <p className={state.error ? 'lcd-status is-error' : 'lcd-status'} data-testid="status">
              {status}
            </p>
            {busy ? <span className="pulse" data-testid="busy" /> : null}
          </div>
          <p className="lcd-value" data-size={size} data-testid="display" aria-live="polite">
            {state.display}
          </p>
        </div>
        <div className="keys">
          {keys.map((key) => {
            const pressed = key.armed !== undefined && state.pending === key.armed && !busy
            return (
              <button
                key={key.aria}
                type="button"
                className={`key tone-${key.tone}${key.span === 2 ? ' span-2' : ''}`}
                aria-label={key.aria}
                aria-pressed={key.armed ? pressed : undefined}
                onClick={(event) => {
                  press(event, key.action)
                }}
              >
                {key.label}
              </button>
            )
          })}
        </div>
      </section>

      <section className="tape" aria-label="Calculation history">
        <div className="tape-head">
          <div>
            <h2>Tape</h2>
            <p>One line for every request.</p>
          </div>
          <button
            type="button"
            className="text-button"
            onClick={(event) => {
              press(event, { type: 'clearHistory' })
            }}
          >
            Clear tape
          </button>
        </div>
        <div className="demos">
          {demos.map((demo) => (
            <button
              key={demo.label}
              type="button"
              className="chip"
              onClick={(event) => {
                event.currentTarget.blur()
                for (const action of demo.actions) void push(action)
              }}
            >
              {demo.label}
            </button>
          ))}
        </div>
        {state.history.length === 0 ? (
          <p className="tape-empty">Finished operations land here. Try 0.1 + 0.2.</p>
        ) : (
          <ol className="tape-list">
            {state.history.map((entry, index) => (
              <li key={`${entry.label}-${entry.result}-${index}`}>
                <button
                  type="button"
                  className="tape-row"
                  aria-label={`${entry.label} equals ${entry.result}. Use this result.`}
                  onClick={(event) => {
                    press(event, { type: 'recall', value: entry.result })
                  }}
                >
                  <span>{entry.label}</span>
                  <span>{entry.result}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <p className="tape-note">
          {state.pending
            ? `Next key continues ${operatorSymbol[state.pending]}.`
            : 'Immediate execution. + runs before ×, because each key is its own request.'}
        </p>
      </section>
    </div>
  )
}
