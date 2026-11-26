// The app's sessions as the orchestrator read them. The mod cannot read the
// app's session list itself, so the orchestrator hands it in with the tool
// `sessions`, and the page shows it with its age. Pure rules: what a list
// may hold, which sessions are a project's, and which belong to none.

import type { AppSession, SessionsReport } from '../types'

const MAX_SESSIONS = 40
const MAX_TITLE = 120
const STATES: readonly string[] = ['running', 'idle', 'archived']
// A clock a little ahead is tolerated; more than this is a mistake. So is a
// time ten years back: seconds given for milliseconds, or 0.
const MAX_AHEAD_MS = 5 * 60 * 1000
const MAX_BEHIND_MS = 10 * 365 * 24 * 60 * 60 * 1000
// A report older than this may no longer be true, and the page says so.
export const SESSIONS_STALE_MS = 30 * 60 * 1000

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

// Characters that draw nothing but can break or reorder a line of text:
// control characters, zero-width and direction marks, line separators.
// Given as numbers, so that none of them stands in this file.
const isUnseen = (code: number): boolean =>
  code <= 0x1f ||
  (code >= 0x7f && code <= 0x9f) ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x2028 && code <= 0x202e) ||
  (code >= 0x2060 && code <= 0x2069) ||
  code === 0xfeff

// A title as one plain line: a direction mark could turn "title: idle"
// around on the page.
const tidyTitle = (title: string): string =>
  Array.from(title, char => (isUnseen(char.codePointAt(0) ?? 0) ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()

// The app gives the time as text; a number of milliseconds is taken too.
const timeOf = (value: unknown, now: number): number | null | 'bad' => {
  if (value === undefined || value === null) return null

  const at = typeof value === 'string' ? Date.parse(value) : typeof value === 'number' ? value : Number.NaN

  return Number.isFinite(at) && at >= now - MAX_BEHIND_MS && at <= now + MAX_AHEAD_MS ? at : 'bad'
}

// The whole list replaces the one before it. One entry that cannot be right
// refuses all of it: half a list would read as "the others are gone".
export const takeSessions = (
  input: Record<string, unknown>,
  repos: string[],
  now: number,
): { held: SessionsReport; answer: string } | { error: string } => {
  const given = input.sessions
  if (!Array.isArray(given)) {
    return { error: 'Give sessions: the list of sessions as the app shows them, also when it is empty.' }
  }
  if (given.length > MAX_SESSIONS) {
    return {
      error: `At most ${MAX_SESSIONS} sessions fit; ${given.length} were given. Leave out archived ones that belong to no project.`,
    }
  }

  const sessions: AppSession[] = []
  for (const [index, entry] of given.entries()) {
    const place = `Session ${index + 1}`
    if (!isObject(entry)) return { error: `${place} is not an object with title and state.` }

    const title = typeof entry.title === 'string' ? tidyTitle(entry.title).slice(0, MAX_TITLE) : ''
    if (title === '') return { error: `${place} needs a title.` }

    const named = `${place} (${JSON.stringify(title)})`
    if (typeof entry.state !== 'string' || !STATES.includes(entry.state)) {
      return { error: `${named} needs a state: running, idle or archived.` }
    }
    const project = entry.project ?? null
    if (project !== null && (typeof project !== 'string' || !repos.includes(project))) {
      return {
        error: `${named} names the unknown project "${String(project)}". Known projects: ${repos.join(', ')}. Leave project out for a session that belongs to none.`,
      }
    }
    const lastActivityAt = timeOf(entry.lastActivityAt, now)
    if (lastActivityAt === 'bad') {
      return {
        error: `${named} has a lastActivityAt that is no time. Give it as the app does, such as 2026-11-20T10:03:16.868Z, or leave it out.`,
      }
    }

    sessions.push({ project, title, state: entry.state as AppSession['state'], lastActivityAt })
  }

  const count = (state: AppSession['state']): number =>
    sessions.filter(session => session.state === state).length
  const strays = sessions.filter(session => session.project === null).length
  const answer =
    sessions.length === 0
      ? 'Recorded: 0 sessions.'
      : `Recorded: ${plural(sessions.length, 'session')} (${count('running')} running, ${count('idle')} idle, ${count('archived')} archived)${
          strays === 0 ? '.' : `; ${strays} ${strays === 1 ? 'belongs' : 'belong'} to no project.`
        }`

  return { held: { at: now, sessions }, answer }
}

// What the store holds from before the dashboard started. Anything that is
// not a whole report is dropped: the card then says nothing instead of
// something wrong. What is taken back is marked: it is from before the
// start, which may itself have stopped a session it calls running.
export const restoreSessions = (stored: unknown): SessionsReport | null => {
  if (!isObject(stored) || typeof stored.at !== 'number' || !Array.isArray(stored.sessions)) {
    return null
  }

  const isWhole = stored.sessions.every(
    one =>
      isObject(one) &&
      typeof one.title === 'string' &&
      typeof one.state === 'string' &&
      STATES.includes(one.state) &&
      (one.project === null || typeof one.project === 'string') &&
      (one.lastActivityAt === null || typeof one.lastActivityAt === 'number'),
  )

  return isWhole
    ? { at: stored.at, sessions: stored.sessions as AppSession[], wasRestored: true }
    : null
}

const RANK: Record<AppSession['state'], number> = { running: 0, idle: 1, archived: 2 }

// The one that works comes first, then the one that was active last; an
// archived one last of all.
const inOrder = (sessions: AppSession[]): AppSession[] =>
  [...sessions].sort(
    (a, b) =>
      RANK[a.state] - RANK[b.state] ||
      (b.lastActivityAt ?? Number.NEGATIVE_INFINITY) - (a.lastActivityAt ?? Number.NEGATIVE_INFINITY),
  )

// A project's sessions; the first is the one its card speaks of.
export const sessionsOf = (report: SessionsReport, repo: string): AppSession[] =>
  inOrder(report.sessions.filter(session => session.project === repo))

// The sessions that belong to no project of the plan: handed in without
// one, or with one that has left the plan since.
export const straySessions = (report: SessionsReport, repos: string[]): AppSession[] =>
  inOrder(report.sessions.filter(session => session.project === null || !repos.includes(session.project)))
