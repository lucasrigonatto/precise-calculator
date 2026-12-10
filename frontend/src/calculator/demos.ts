import type { Action } from './model.ts'

export type Demo = {
  label: string
  actions: Action[]
}

const clear: Action = { type: 'clear' }

function digits(value: string): Action[] {
  return value.split('').map((digit) =>
    digit === '.' ? { type: 'decimal' } : { type: 'digit', digit },
  )
}

export const demos: Demo[] = [
  {
    label: '0.1 + 0.2',
    actions: [
      clear,
      ...digits('0.1'),
      { type: 'operator', operator: 'add' },
      ...digits('0.2'),
      { type: 'equals' },
    ],
  },
  {
    label: '100 ÷ 3',
    actions: [
      clear,
      ...digits('100'),
      { type: 'operator', operator: 'divide' },
      ...digits('3'),
      { type: 'equals' },
    ],
  },
  {
    label: '√2',
    actions: [clear, ...digits('2'), { type: 'sqrt' }],
  },
]
