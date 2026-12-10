import { useEffect, useMemo, useState } from 'react'
import { createClient, type CalculatorClient } from './api/client.ts'
import { Calculator } from './components/Calculator.tsx'

type Health = 'checking' | 'up' | 'down'

const healthLabel: Record<Health, string> = {
  checking: 'Checking the API',
  up: 'API connected',
  down: 'API unreachable',
}

export default function App({ client }: { client?: CalculatorClient }) {
  const api = useMemo(() => client ?? createClient(), [client])
  const [health, setHealth] = useState<Health>('checking')

  useEffect(() => {
    let cancelled = false
    async function check() {
      const ok = await api.health()
      if (!cancelled) setHealth(ok ? 'up' : 'down')
    }
    void check()
    const id = window.setInterval(() => {
      void check()
    }, 8000)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [api])

  return (
    <div className="page">
      <header className="top">
        <div>
          <div className="title-row">
            <span className="mark" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            <div>
              <p className="eyebrow">Decimal arithmetic</p>
              <h1>Exact</h1>
            </div>
          </div>
          <p className="lede">
            Results come from the API as decimal strings, so 0.1 + 0.2 is 0.3.
          </p>
        </div>
        <p className={`status status-${health}`}>
          <span className="dot" aria-hidden="true" />
          {healthLabel[health]}
        </p>
      </header>
      <Calculator client={api} />
      <footer className="foot">
        <p>
          <kbd>0-9</kbd> <kbd>.</kbd> <kbd>+</kbd> <kbd>-</kbd> <kbd>*</kbd> <kbd>/</kbd>{' '}
          <kbd>^</kbd> <kbd>%</kbd> <kbd>s</kbd> square root <kbd>Enter</kbd> equals <kbd>Esc</kbd>{' '}
          clear
        </p>
      </footer>
    </div>
  )
}
