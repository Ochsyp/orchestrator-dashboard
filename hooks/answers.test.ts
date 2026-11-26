import { expect, test } from 'claude-code/testing'

import type { Decision } from '../types'
import { addAnswer, answersName, firstAnswers } from './answers'

const NOW = Date.parse('2026-11-14T12:00:00Z')

const decision = (part: Partial<Decision> = {}): Decision => ({
  id: 'd7',
  project: 'alpha',
  kind: 'plan',
  question: 'Approve the plan for phase 2?',
  detail: 'Three tasks.',
  options: ['Approve', 'Change it'],
  askedAt: NOW - 60_000,
  answer: 'Approve',
  answeredAt: NOW,
  ...part,
})

const linesOf = (text: string | undefined) =>
  (text ?? '')
    .split('\n')
    .filter(line => line !== '')
    .map(line => JSON.parse(line) as Record<string, unknown>)

test('an answer becomes one line: what was asked, of which project and kind, the answer and both times', () => {
  const text = addAnswer('', decision())

  expect(text.endsWith('\n')).toBe(true)
  expect(linesOf(text)).toEqual([
    {
      id: 'd7',
      project: 'alpha',
      kind: 'Phase plan',
      question: 'Approve the plan for phase 2?',
      answer: 'Approve',
      askedAt: NOW - 60_000,
      answeredAt: NOW,
    },
  ])
})

test('a decision about the setup itself is filed under Dashboard', () => {
  expect(linesOf(addAnswer('', decision({ project: '*' })))[0]?.project).toBe('Dashboard')
})

test('each answer stays on its own line, whatever line breaks it was typed with', () => {
  const first = addAnswer('', decision({ answer: 'Yes,\nbut later' }))
  const second = addAnswer(first, decision({ id: 'd8', answer: 'No' }))

  expect(second.split('\n').length).toBe(3)
  expect(linesOf(second).map(line => line.answer)).toEqual(['Yes, but later', 'No'])
})

test('a file whose last line was cut off gets a line break first, and a long text is cut', () => {
  const text = addAnswer('{"id":"d1","ans', decision({ question: 'q'.repeat(3000), answer: 'a'.repeat(5000) }))
  const line = JSON.parse(text.split('\n')[1] ?? '') as { question: string; answer: string }

  expect(text.startsWith('{"id":"d1","ans\n')).toBe(true)
  expect(line.question.length).toBe(1000)
  expect(line.answer.length).toBe(2000)
})

test('a decision without an answer adds nothing', () => {
  expect(addAnswer('x\n', decision({ answer: null, answeredAt: null }))).toBe('x\n')
})

test('the log is one file per month, named by the month the answer was given in', () => {
  expect(answersName(NOW)).toBe('answers-2026-11.jsonl')
  expect(answersName(Date.parse('2027-01-01T00:00:00Z'))).toBe('answers-2027-01.jsonl')
  // By the same clock everywhere, so an answer at midnight has one home.
  expect(answersName(Date.parse('2026-12-31T23:59:59Z'))).toBe('answers-2026-12.jsonl')
})

test('the first fill sorts every answered decision the store holds into its month, oldest answer first', () => {
  const files = firstAnswers([
    decision({ id: 'd3', answeredAt: NOW }),
    decision({ id: 'd4', answer: null, answeredAt: null }),
    decision({ id: 'd2', answeredAt: NOW - 5000 }),
    decision({ id: 'd1', answeredAt: Date.parse('2026-10-30T09:00:00Z') }),
  ])

  expect(Object.keys(files).sort()).toEqual(['answers-2026-10.jsonl', 'answers-2026-11.jsonl'])
  expect(linesOf(files['answers-2026-10.jsonl']).map(line => line.id)).toEqual(['d1'])
  expect(linesOf(files['answers-2026-11.jsonl']).map(line => line.id)).toEqual(['d2', 'd3'])
  expect(firstAnswers([])).toEqual({})
})
