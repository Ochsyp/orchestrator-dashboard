// Decisions: questions only the user can answer. The orchestrator opens one
// with a few suggested answers, the page shows it with buttons, and the
// answer is stored exactly once. Nothing here acts; it only keeps the list.

import type { Decision, DecisionKind } from '../types'

export type DecisionsHeld = { decisions: Decision[]; counter: number }
export type DecideInput = {
  project?: unknown
  kind?: unknown
  question?: unknown
  options?: unknown
  detail?: unknown
}

const KINDS: readonly string[] = [
  'plan',
  'merge',
  'design',
  'release',
  'public',
  'privacy',
  'dependency',
  'other',
]
const MAX_QUESTION = 500
const MAX_OPTION = 80
const MAX_HINT = 200
const MAX_DETAIL = 2000
// Answered decisions are only kept so a late duplicate can be recognised.
const ANSWERED_KEPT = 20

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

// A question and its options are one line each. Flattening line breaks keeps
// a session from writing text that would read as a separate line (an
// "Answer:" of its own, say) when the decision is shown or handed on.
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// One suggested answer: a short text, or a label with a line that says what
// choosing it leads to. The label is what the user answers with.
const optionOf = (value: unknown): { label: string; hint: string | null } | null => {
  if (filled(value)) return { label: oneLine(value).slice(0, MAX_OPTION), hint: null }
  if (!isObject(value) || !filled(value.label)) return null
  if (value.description !== undefined && typeof value.description !== 'string') return null

  return {
    label: oneLine(value.label).slice(0, MAX_OPTION),
    hint: filled(value.description) ? oneLine(value.description).slice(0, MAX_HINT) : null,
  }
}

const optionsOf = (value: unknown): { labels: string[]; hints: (string | null)[] } | null => {
  if (!Array.isArray(value)) return null

  const options = value.map(optionOf)
  if (options.some(one => one === null)) return null

  const labels = options.map(one => one?.label ?? '')
  const isDistinct = new Set(labels).size === labels.length

  return labels.length >= 2 && labels.length <= 4 && isDistinct
    ? { labels, hints: options.map(one => one?.hint ?? null) }
    : null
}

export const openDecision = (
  input: DecideInput,
  held: DecisionsHeld,
  repos: string[],
  now: number,
): { held: DecisionsHeld; decision: Decision } | { error: string } => {
  if (typeof input.project !== 'string' || !repos.includes(input.project)) {
    return {
      error: `Unknown project "${String(input.project)}". Known projects: ${repos.join(', ')}.`,
    }
  }
  if (typeof input.kind !== 'string' || !KINDS.includes(input.kind)) {
    return { error: `A decision needs a kind: ${KINDS.join(', ')}.` }
  }
  if (!filled(input.question)) return { error: 'A decision needs a question.' }

  const options = optionsOf(input.options)
  if (options === null) {
    return { error: 'A decision needs 2 to 4 different suggested answers, as short texts.' }
  }

  const counter = held.counter + 1
  const decision: Decision = {
    id: `d${counter}`,
    project: input.project,
    kind: input.kind as DecisionKind,
    question: oneLine(input.question).slice(0, MAX_QUESTION),
    detail: filled(input.detail) ? input.detail.trim().slice(0, MAX_DETAIL) : null,
    options: options.labels,
    // Hints are stored only when at least one answer has one.
    ...(options.hints.some(hint => hint !== null) ? { hints: options.hints } : {}),
    askedAt: now,
    answer: null,
    answeredAt: null,
  }

  return { held: { decisions: [...held.decisions, decision], counter }, decision }
}

const trimAnswered = (decisions: Decision[]): Decision[] => {
  const answered = decisions.filter(one => one.answer !== null)
  const dropped = new Set(answered.slice(0, -ANSWERED_KEPT).map(one => one.id))

  return decisions.filter(one => !dropped.has(one.id))
}

export const answerDecision = (
  id: string,
  answer: string,
  held: DecisionsHeld,
  now: number,
): { held: DecisionsHeld; decision: Decision } | { error: 'unknown decision' | 'already answered' } => {
  const found = held.decisions.find(one => one.id === id)
  if (!found) return { error: 'unknown decision' }
  if (found.answer !== null) return { error: 'already answered' }

  const decision = { ...found, answer, answeredAt: now }
  const decisions = held.decisions.map(one => (one.id === id ? decision : one))

  return { held: { ...held, decisions: trimAnswered(decisions) }, decision }
}

export const withdrawDecision = (
  id: string,
  held: DecisionsHeld,
): { held: DecisionsHeld } | { error: string } => {
  const found = held.decisions.find(one => one.id === id)
  if (!found) return { error: `There is no decision "${id}".` }
  if (found.answer !== null) return { error: `Decision "${id}" is already answered.` }

  return { held: { ...held, decisions: held.decisions.filter(one => one.id !== id) } }
}
