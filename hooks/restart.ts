// A restart of the app that the user asked for on the dashboard. A restart
// cuts every running session, so the page must not say "safe" before each
// working project has saved (or is known to have stopped). Pure rules: who
// was asked, who has answered, and what the page says.

import type { RestartMark, RestartRequest } from '../types'

const MAX_TEXT = 300

export type RestartBand = {
  title: string
  isSafe: boolean
  lines: { project: string; state: RestartMark['state']; text: string }[]
}

// One click opens a request; a click while one is open changes nothing, so
// the orchestrator is told once.
export const askRestart = (
  held: RestartRequest | null,
  working: string[],
  now: number,
): { held: RestartRequest; isNew: boolean } =>
  held !== null
    ? { held, isNew: false }
    : {
        held: {
          askedAt: now,
          projects: Object.fromEntries(
            working.map(repo => [repo, { state: 'asked' as const, text: null, at: now }]),
          ),
        },
        isNew: true,
      }

const waitingOf = (held: RestartRequest): string[] =>
  Object.entries(held.projects)
    .filter(([, mark]) => mark.state === 'asked')
    .map(([repo]) => repo)

// The orchestrator's word on one project: it saved, or it is not running
// (and so cannot answer). Either one needs a line on where its work stands.
export const markRestart = (
  input: Record<string, unknown>,
  held: RestartRequest | null,
  repos: string[],
  now: number,
): { held: RestartRequest; answer: string } | { error: string } => {
  if (held === null) return { error: 'No restart was asked for on the dashboard.' }

  const project = input.project
  if (typeof project !== 'string' || !repos.includes(project)) {
    return { error: `Unknown project "${String(project)}". Known projects: ${repos.join(', ')}.` }
  }
  const given = [input.saved, input.stopped].filter(value => value !== undefined)
  const said = given[0]
  if (given.length !== 1 || typeof said !== 'string' || said.trim() === '') {
    return {
      error: 'Give either saved or stopped, as one line on where the project stands.',
    }
  }
  const state = input.saved !== undefined ? 'saved' : 'stopped'
  const next: RestartRequest = {
    ...held,
    projects: {
      ...held.projects,
      [project]: { state, text: said.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT), at: now },
    },
  }
  const left = waitingOf(next).length
  const total = Object.keys(next.projects).length

  return {
    held: next,
    answer:
      left === 0
        ? `Recorded: ${project} has ${state}. All have answered: the page says it is safe to restart.`
        : `Recorded: ${project} has ${state}. ${left} of ${total} still to answer.`,
  }
}

// What the page shows while a request is open; null without one. Nothing
// reads safe before the orchestrator has taken the request, and a project
// that started working after the click counts as not yet saved.
export const restartBand = (
  held: RestartRequest | null,
  workingNow: string[] = [],
): RestartBand | null => {
  if (held === null) return null

  const late = workingNow.filter(repo => held.projects[repo] === undefined)
  const lines: RestartBand['lines'] = [
    ...Object.entries(held.projects).map(([project, mark]) => ({
      project,
      state: mark.state,
      text: mark.text ?? 'has not answered yet',
    })),
    ...late.map(project => ({
      project,
      state: 'asked' as const,
      text: 'started working after the request',
    })),
  ]
  const answered = lines.filter(line => line.state !== 'asked').length
  const isTold = held.toldAt !== undefined
  const isSafe = isTold && answered === lines.length

  return {
    title: isSafe
      ? 'Safe to restart now'
      : isTold
        ? `Restart asked: ${answered} of ${lines.length} sessions have saved. Do not restart yet.`
        : 'Restart asked: the orchestrator has not taken the request yet. Do not restart yet.',
    isSafe,
    lines,
  }
}

const MARKS: readonly string[] = ['asked', 'saved', 'stopped']

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// A request read back from the store, or null when it is not whole: a
// damaged one must not stop the board.
export const restoreRestart = (stored: unknown): RestartRequest | null => {
  if (!isObject(stored) || typeof stored.askedAt !== 'number' || !isObject(stored.projects)) {
    return null
  }
  const isWhole = Object.values(stored.projects).every(
    mark =>
      isObject(mark) &&
      typeof mark.state === 'string' &&
      MARKS.includes(mark.state) &&
      (mark.text === null || typeof mark.text === 'string') &&
      typeof mark.at === 'number',
  )

  return isWhole ? (stored as RestartRequest) : null
}
