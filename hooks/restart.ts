// A restart of the app that the user asked for on the dashboard. A restart
// cuts every running session, so the page must not say "safe" before each
// working project has saved (or is known to have stopped). Pure rules: who
// was asked, who has answered, and what the page says.

import type { Dashboard, RestartMark, RestartRequest, SessionsReport, StatusKind } from '../types'
import { isSessionWorking } from './badge'
import { SESSIONS_STALE_MS, sessionsOf } from './sessions'
import { isObject } from './util'

const MAX_TEXT = 300
// How old the app's session list may be for the band to read safe. The
// orchestrator hands it in, so it is never quite now; past this it may no
// longer be true, and the band cannot tell.
export const RESTART_LIST_MS = 5 * 60_000

// What the page knows about who works: the orchestrator's last report on
// each project (report tool), and the app's sessions as last handed in.
export type RestartFacts = {
  now: number
  repos: string[]
  reports: Record<string, { state: string; at: number; isWaiting?: boolean }>
  sessions: SessionsReport | null
}

export const restartFactsOf = (board: Dashboard | null, now: number): RestartFacts => ({
  now,
  repos: (board?.rows ?? []).map(row => row.repo),
  reports: Object.fromEntries(
    (board?.rows ?? []).flatMap(row =>
      row.statusAt === null
        ? []
        : [[row.repo, { state: row.status.state, at: row.statusAt, ...(row.isWaiting === true ? { isWaiting: true } : {}) }]],
    ),
  ),
  sessions: board?.sessions ?? null,
})

const isListed = (sessions: SessionsReport, repo: string): boolean =>
  sessionsOf(sessions, repo).some(session => session.state === 'running')

// Whether a project works now, by the rule of its card's badge: the
// orchestrator's report, or the session list while it is fresh, the newer
// of the two deciding.
const worksNow = (facts: RestartFacts, repo: string): boolean => {
  const report = facts.reports[repo]
  const list = facts.sessions

  return isSessionWorking(
    report === undefined ? null : { state: report.state as StatusKind, at: report.at, isWaiting: report.isWaiting === true },
    list === null
      ? null
      : {
          isRunning: isListed(list, repo),
          at: list.at,
          isFresh: list.wasRestored !== true && facts.now - list.at <= SESSIONS_STALE_MS,
        },
  )
}

// The projects a click on "Request restart" asks to save.
export const workingAtClick = (facts: RestartFacts): string[] => facts.repos.filter(repo => worksNow(facts, repo))

// Whether a project that was marked worked again after its mark: the
// orchestrator reported it working since, or a session list handed in since
// shows its session running. Nobody need have said a word: the app itself
// can wake a session that had saved.
const workedSince = (facts: RestartFacts, repo: string, at: number): boolean => {
  const report = facts.reports[repo]
  const list = facts.sessions

  return (
    (report?.state === 'working' && report.at > at) ||
    (list !== null && list.wasRestored !== true && list.at > at && isListed(list, repo))
  )
}

const STARTED_AFTER_REQUEST = 'started working after the request'
const startedAgain = (state: 'saved' | 'stopped'): string =>
  state === 'saved' ? 'started again after it saved' : 'started again after it was marked as stopped'
const LATE_TEXTS: readonly string[] = [STARTED_AFTER_REQUEST, startedAgain('saved'), startedAgain('stopped')]

// A project seen at work while the request is open, after its mark or
// without one, is asked again in the request itself, with why. A later list
// that shows it idle does not take that back: idle is not saved, the
// session may have left its work half done. Only a new mark ends it. The
// same request comes back when nothing changed.
export const noteRestartWork = (held: RestartRequest | null, facts: RestartFacts): RestartRequest | null => {
  if (held === null || held.restartedAt !== undefined) return held

  const seen: RestartRequest['projects'] = {}
  for (const [project, mark] of Object.entries(held.projects)) {
    if (mark.state !== 'asked' && workedSince(facts, project, mark.at)) {
      seen[project] = { state: 'asked', text: startedAgain(mark.state), at: facts.now }
    }
  }
  for (const project of facts.repos) {
    if (held.projects[project] !== undefined || !worksNow(facts, project)) continue

    seen[project] = { state: 'asked', text: STARTED_AFTER_REQUEST, at: facts.now }
  }

  return Object.keys(seen).length === 0 ? held : { ...held, projects: { ...held.projects, ...seen } }
}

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
        ? `Recorded: ${project} has ${state}. All have answered. Now hand in the app's sessions with the sessions tool: the page reads safe only with a session list handed in after the last answer, at most ${RESTART_LIST_MS / 60_000} minutes old, that shows none of them working.`
        : `Recorded: ${project} has ${state}. ${left} of ${total} still to answer.`,
  }
}

// What the page shows while a request is open; null without one. Nothing
// reads safe before the orchestrator has taken the request. A project that
// works after the click without being asked, or works again after its mark,
// counts as not saved. And "safe" needs a session list handed in after the
// last answer, at most RESTART_LIST_MS old: only it shows a session that
// the app started again by itself.
export const restartBand = (held: RestartRequest | null, facts: RestartFacts): RestartBand | null => {
  if (held === null) return null

  type Line = RestartBand['lines'][number] & { isLate: boolean }
  const lines: Line[] = Object.entries(held.projects).map(([project, mark]) => {
    if (mark.state !== 'asked' && workedSince(facts, project, mark.at)) {
      return { project, state: 'asked', text: startedAgain(mark.state), isLate: true }
    }
    const isLate = mark.state === 'asked' && mark.text !== null && LATE_TEXTS.includes(mark.text)

    return { project, state: mark.state, text: mark.text ?? 'has not answered yet', isLate }
  })
  for (const project of facts.repos) {
    if (held.projects[project] !== undefined || !worksNow(facts, project)) continue

    lines.push({ project, state: 'asked', text: STARTED_AFTER_REQUEST, isLate: true })
  }
  const answered = lines.filter(line => line.state !== 'asked').length
  const late = lines.filter(line => line.isLate).length
  const isTold = held.toldAt !== undefined
  const lastAnswer = Math.max(
    held.toldAt ?? held.askedAt,
    ...Object.values(held.projects).flatMap(mark => (mark.state === 'asked' ? [] : [mark.at])),
  )
  const list = facts.sessions
  const isListFresh =
    list !== null && list.wasRestored !== true && list.at >= lastAnswer && facts.now - list.at <= RESTART_LIST_MS
  const isSafe = isTold && answered === lines.length && isListFresh

  return {
    title: !isTold
      ? 'Restart asked: the orchestrator has not taken the request yet. Do not restart yet.'
      : late > 0
        ? `Do not restart: ${late} session${late === 1 ? '' : 's'} started work after the request.`
        : answered < lines.length
          ? `Restart asked: ${answered} of ${lines.length} sessions have saved. Do not restart yet.`
          : !isListFresh
            ? 'Cannot tell yet whether sessions work: waiting for a fresh session list. Do not restart yet.'
            : 'Safe to restart now',
    isSafe,
    lines: lines.map(({ isLate: _late, ...line }) => line),
  }
}

const MARKS: readonly string[] = ['asked', 'saved', 'stopped']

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
