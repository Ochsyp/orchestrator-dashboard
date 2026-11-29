// What the orchestrator may hand the dashboard: a status line for a project,
// a finished step, a note for the user, what a pull request waits for, or a
// request to clear. Nothing here acts on anything; it only decides what gets
// stored and what the model is told.

import type { Activity, Note, Override, PrWait, ReadyReport, Row, StatusKind } from '../types'
import { entryFor, prKey } from './ready'

export type Held = {
  overrides: Record<string, Override>
  notes: Note[]
  activity: Record<string, Activity[]>
  // Review and privacy results, one per project, each for one commit.
  ready?: Record<string, ReadyReport>
  // What a pull request waits for, by `prKey`, for any commit. Not to be
  // confused with the user's holds of sessions (hold.ts).
  waits?: Record<string, PrWait>
}
// The open pull requests of each project, each with the commit at its tip.
// One alone may be given without a list.
type At = { number: number; headOid: string }
export type Shown = Record<string, At | At[] | undefined>
export type ReportInput = {
  project?: unknown
  state?: unknown
  text?: unknown
  waiting?: unknown
  clear?: unknown
  done?: unknown
  detail?: unknown
  note?: unknown
  clearNotes?: unknown
  pr?: unknown
  commit?: unknown
  review?: unknown
  privacy?: unknown
  findings?: unknown
  waitsFor?: unknown
  waitOver?: unknown
}

const STATES: readonly string[] = ['working', 'you', 'idle', 'blocked', 'error']
const REVIEWS: readonly string[] = ['clean', 'blocking']
const PRIVACIES: readonly string[] = ['clean', 'findings']
const MAX_TEXT = 80
const MAX_NOTES = 20
const MAX_NOTE_TEXT = 300
// A shorter start of a commit id could fit more than one commit.
const MIN_COMMIT_CHARS = 7
const MAX_STEP_TEXT = 160
const MAX_STEPS = 20
const MAX_FINDINGS = 8
const MAX_FINDING_TEXT = 240
const MAX_WAIT_TEXT = 80

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

const isPrNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0

const openOf = (shown: Shown, project: string): At[] => {
  const given = shown[project]

  return given === undefined ? [] : Array.isArray(given) ? given : [given]
}

// The open pull request a result or a wait is for, or why it cannot be.
const findOpen = (open: At[], project: string, pr: number): At | { error: string } => {
  if (open.length === 0) return { error: `${project} has no open pull request on the dashboard.` }

  const at = open.find(one => one.number === pr)
  if (at !== undefined) return at

  const only = open[0]

  return {
    error:
      open.length === 1 && only !== undefined
        ? `${project} #${pr} is not the pull request shown on the dashboard (#${only.number}).`
        : `${project} #${pr} is not an open pull request on the dashboard (open: ${open.map(one => `#${one.number}`).join(', ')}).`,
  }
}

// The review's findings as a few plain lines: a list, or one text with a
// finding per line. null when it is neither.
const findingsOf = (value: unknown): string[] | null => {
  const lines = typeof value === 'string' ? value.split(/\r?\n/) : value
  if (!Array.isArray(lines)) return null

  return lines
    .filter(filled)
    .map(line => line.replace(/\s+/g, ' ').trim().slice(0, MAX_FINDING_TEXT))
    .slice(0, MAX_FINDINGS)
}

export const applyReport = (
  input: ReportInput,
  held: Held,
  repos: string[],
  now: number,
  shown: Shown = {},
): { held: Held; answer: string; detail?: string } | { error: string } => {
  // What the session wrote about a finished step, as given; the history
  // file's own rules tidy and cut it.
  let detail: string | undefined
  let overrides = held.overrides
  let notes = held.notes
  let activity = held.activity
  let ready = held.ready
  let waits = held.waits
  const done: string[] = []
  const project = input.project
  const hasResult = input.review !== undefined || input.privacy !== undefined
  const hasWait = input.waitsFor !== undefined || input.waitOver !== undefined

  if (project !== undefined && (typeof project !== 'string' || !repos.includes(project))) {
    return {
      error: `Unknown project "${String(project)}". Known projects: ${repos.join(', ')}.`,
    }
  }
  if (project === undefined && filled(input.done)) {
    return { error: 'A finished step needs the project it belongs to.' }
  }
  if (project === undefined && hasResult) {
    return { error: 'A review or privacy result needs the project it belongs to.' }
  }
  if (input.detail !== undefined && (typeof input.detail !== 'string' || !filled(input.done))) {
    return {
      error:
        typeof input.detail === 'string'
          ? 'A detail belongs to a finished step: give done in the same call.'
          : 'A detail is a text: a few paragraphs on what the step did.',
    }
  }
  if (input.findings !== undefined && input.review === undefined) {
    return {
      error: 'Findings belong to a review result: give review (clean or blocking) in the same call.',
    }
  }
  // Waiting is said of a session that works: one that waits for a long run
  // of its own. Any other state cannot wait in that sense.
  if (
    input.waiting !== undefined &&
    (typeof input.waiting !== 'boolean' || (input.waiting && input.state !== 'working'))
  ) {
    return {
      error:
        'waiting is true or false and goes with state working: the session waits for a long run of its own.',
    }
  }
  if (input.waitsFor !== undefined && input.waitOver !== undefined) {
    return { error: 'Give waitsFor or waitOver, not both.' }
  }
  if (hasWait && project === undefined) {
    return { error: 'waitsFor and waitOver need the project and the pull request (pr) they belong to.' }
  }
  if (input.waitOver !== undefined && input.waitOver !== true) {
    return { error: 'waitOver is true, to lift what the pull request waits for.' }
  }
  if (input.waitsFor !== undefined && !filled(input.waitsFor)) {
    return {
      error: 'waitsFor is one line on what the pull request waits for, such as "the stick check".',
    }
  }

  if (typeof project === 'string') {
    const hasStatus = input.state !== undefined || input.text !== undefined
    if (input.clear === true) {
      // Dropping the reported line hands the row back to what GitHub shows.
      overrides = Object.fromEntries(
        Object.entries(overrides).filter(([repo]) => repo !== project),
      )
      done.push(`${project} status cleared.`)
    } else if (hasStatus || (!filled(input.done) && !hasResult && !hasWait)) {
      if (
        typeof input.state !== 'string' ||
        !STATES.includes(input.state) ||
        !filled(input.text)
      ) {
        return {
          error:
            'A project needs a state (working, you, idle, blocked or error) with a text, a finished step (done), or clear.',
        }
      }
      const text = input.text.trim().slice(0, MAX_TEXT)
      // Each status report says anew whether the session waits: one without
      // the word ends the waiting. A finished step alone does not.
      const isWaiting = input.waiting === true
      overrides = {
        ...overrides,
        [project]: {
          state: input.state as StatusKind,
          text,
          at: now,
          ...(isWaiting ? { isWaiting: true as const } : {}),
        },
      }
      done.push(
        `${project} is ${input.state}${isWaiting ? ', waiting for its own run' : ''} (${text}).`,
      )
    }
    if (filled(input.done)) {
      const step = { text: input.done.trim().slice(0, MAX_STEP_TEXT), at: now }
      activity = { ...activity, [project]: [...(activity[project] ?? []), step].slice(-MAX_STEPS) }
      // The longer account goes into the history file only; the card and
      // the store keep the one line.
      if (filled(input.detail)) detail = input.detail
      done.push(detail === undefined ? `${project} step noted.` : `${project} step noted, with its account.`)
      // The status line, and whether the session waits for its own run,
      // stay as they are: a step can be done while that run goes on. A wait
      // is the exception: it does not end with time (see model.ts), and a
      // step finished after it shows the work went on, so it ends there,
      // unless this very call reports a status of its own.
      if (!hasStatus && overrides[project]?.state === 'blocked') {
        overrides = Object.fromEntries(Object.entries(overrides).filter(([repo]) => repo !== project))
      }
    }
    if (hasResult) {
      // A result belongs to one open pull request of the project, at the
      // commit the dashboard holds for it: that is what the user would merge.
      const open = openOf(shown, project)
      const isKnown = (value: unknown, known: readonly string[]): boolean =>
        value === undefined || (typeof value === 'string' && known.includes(value))
      if (!isPrNumber(input.pr)) {
        return { error: 'A review or privacy result needs the pull request number (pr).' }
      }
      if (!isKnown(input.review, REVIEWS) || !isKnown(input.privacy, PRIVACIES)) {
        return { error: 'review is clean or blocking; privacy is clean or findings.' }
      }
      const findings = input.findings === undefined ? [] : findingsOf(input.findings)
      if (findings === null) {
        return { error: 'findings is a list of plain lines, or one text with a finding per line.' }
      }
      if (!filled(input.commit)) {
        return {
          error:
            'A review or privacy result needs the commit it was made for (commit): the full id or its first 7 characters or more.',
        }
      }
      const at = findOpen(open, project, input.pr)
      if ('error' in at) return at
      // The result was made for one commit. If the pull request is at
      // another one by now, the result says nothing about what would be
      // merged, so it is refused instead of being stamped with the new commit.
      const commit = input.commit.trim().toLowerCase()
      const held = at.headOid.toLowerCase()
      if (commit !== held && (commit.length < MIN_COMMIT_CHARS || !held.startsWith(commit))) {
        return {
          error: `${project} #${at.number} is at commit ${at.headOid.slice(0, 7)} on the dashboard, but the result is for ${commit.slice(0, 7)}. Nothing was recorded: a result only counts for the commit it was made for.`,
        }
      }
      const last = entryFor(ready, project, at.number)
      const base =
        last !== undefined && last.pr === at.number && last.headOid === at.headOid
          ? last
          : { pr: at.number, headOid: at.headOid, review: null, privacy: null }
      // A new review result brings its own findings, or none: the old ones
      // described the review it replaces. A privacy result leaves them.
      const { findings: kept, ...rest } = base as ReadyReport
      const found = input.review === undefined ? (kept ?? []) : findings
      const next: ReadyReport = {
        ...rest,
        review: (input.review as ReadyReport['review'] | undefined) ?? base.review,
        privacy: (input.privacy as ReadyReport['privacy'] | undefined) ?? base.privacy,
        at: now,
        ...(found.length > 0 ? { findings: found } : {}),
      }
      const counted =
        found.length === 0 ? '' : ` (${found.length} finding${found.length === 1 ? '' : 's'})`
      // One entry per pull request. An entry under the bare project name is
      // from before that; once its pull request has its own, it goes.
      // Results of this project's pull requests that are no longer open go
      // too, so the store does not grow with every merge. Other projects'
      // entries, and an old-style entry of another open pull request, stay.
      const isOpen = (pr: number): boolean => open.some(one => one.number === pr)
      const others = Object.fromEntries(
        Object.entries(ready ?? {}).filter(([key, one]) => {
          const isOwn = key === project || key.startsWith(`${project}#`)

          return !isOwn || (isOpen(one.pr) && !(key === project && one.pr === at.number))
        }),
      )
      ready = { ...others, [prKey(project, at.number)]: next }
      done.push(
        `${project} #${at.number} at ${at.headOid.slice(0, 7)}: review ${next.review ?? 'not reported'}${counted}, privacy ${next.privacy ?? 'not reported'}.`,
      )
    }
    if (hasWait) {
      // A wait belongs to one open pull request, but to no commit: what it
      // waits for (a check on hardware, a run elsewhere) outlasts a push.
      if (!isPrNumber(input.pr)) {
        return { error: 'waitsFor and waitOver need the pull request number (pr).' }
      }
      const open = openOf(shown, project)
      const at = findOpen(open, project, input.pr)
      if ('error' in at) return at

      const key = prKey(project, at.number)
      const had = waits?.[key]?.pr === at.number
      // Waits of this project's pull requests that are no longer open go,
      // as results do; other projects' stay.
      const kept = Object.fromEntries(
        Object.entries(waits ?? {}).filter(
          ([name, one]) =>
            !name.startsWith(`${project}#`) || (name !== key && open.some(pr => pr.number === one.pr)),
        ),
      )
      if (typeof input.waitsFor === 'string') {
        const reason = input.waitsFor.replace(/\s+/g, ' ').trim().slice(0, MAX_WAIT_TEXT)
        waits = { ...kept, [key]: { pr: at.number, reason, at: now } }
        done.push(`${project} #${at.number} waits for: ${reason}.`)
      } else {
        waits = kept
        done.push(had ? `${project} #${at.number} no longer waits.` : `${project} #${at.number} was not waiting.`)
      }
    }
  }
  if (input.clearNotes === true) {
    notes = []
    done.push('notes cleared.')
  }
  if (filled(input.note)) {
    notes = [...notes, { text: input.note.trim().slice(0, MAX_NOTE_TEXT), at: now }].slice(
      -MAX_NOTES,
    )
    done.push('note added.')
  }
  if (done.length === 0) {
    return {
      error:
        'Nothing to record: give a project with a state and a text or a finished step, a note, or clearNotes.',
    }
  }

  return {
    held: {
      overrides,
      notes,
      activity,
      ...(ready === undefined ? {} : { ready }),
      ...(waits === undefined ? {} : { waits }),
    },
    answer: `Recorded: ${done.join(' ')}`,
    ...(detail === undefined ? {} : { detail }),
  }
}

// The waits after GitHub answered: one of a pull request that is no longer
// open goes, so a pull request reopened later starts without it. A repo
// GitHub did not answer for keeps every wait. The same record comes back
// when nothing goes, so the caller can tell whether to write the store.
export const keepOpenWaits = (
  waits: Record<string, PrWait>,
  isAnswered: (repo: string) => boolean,
  isOpen: (repo: string, pr: number) => boolean,
): Record<string, PrWait> => {
  const kept = Object.entries(waits).filter(([key, one]) => {
    const repo = key.slice(0, key.lastIndexOf('#'))

    return !isAnswered(repo) || isOpen(repo, one.pr)
  })

  return kept.length === Object.keys(waits).length ? waits : Object.fromEntries(kept)
}

// The waits as the store held them: only entries of the right shape, so a
// damaged one can never make a row say something odd.
export const restoreWaits = (held: Record<string, unknown>): Record<string, PrWait> =>
  Object.fromEntries(
    Object.entries(held).filter(([, one]) => {
      const wait = one as Partial<PrWait> | null

      return (
        typeof wait === 'object' &&
        wait !== null &&
        isPrNumber(wait.pr) &&
        filled(wait.reason) &&
        typeof wait.at === 'number'
      )
    }),
  ) as Record<string, PrWait>

// One line per project, in the shape the old report printed, so the two can
// be compared side by side.
export const statusText = (
  rows: Pick<Row, 'repo' | 'merged' | 'total' | 'status' | 'neverRead'>[],
): string =>
  rows
    .map(row => {
      const steps = row.neverRead === true ? 'steps not read yet' : `${row.merged}/${row.total} merged`

      return `${row.repo}: ${steps}; ${row.status.state}: ${row.status.text}`
    })
    .join('\n')
