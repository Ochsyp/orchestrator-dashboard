// What the page may ask for, such as answering a decision, merging a pull
// request or publishing a drafted release. Every action is checked here
// before anything acts on it, because it arrives as text from a web page.

import type { MergeMethod, Plan, Priority, RepoData } from '../types'
import { MAX_TAG } from './github'
import { openPrs, shownDraft } from './model'
import { MAX_ANSWER, MAX_STEP_ANSWER, isObject } from './util'

export type Action =
  | { type: 'answer'; id: string; answer: string }
  // `headOid` is the commit the page showed when the user confirmed.
  | { type: 'merge'; repo: string; pr: number; headOid: string }
  // `tag` is the drafted release the page showed when the user confirmed.
  | { type: 'publish'; repo: string; tag: string }
  | { type: 'priority'; repo: string; value: Priority }
  // The user opened a project's window, or asked for more of its history.
  | { type: 'seen'; repo: string }
  | { type: 'older'; repo: string }
  // Hand work: the current step is done or skipped, or its command is run.
  // A run never carries the command itself, only the fingerprint of the one
  // the page showed; `confirmed` is the second yes for "cannot be undone".
  // `failed` is the user saying the step did not work, with a line on what
  // happened if they wrote one. `answer` goes with Done on a step that asks
  // the user to type something.
  | {
      type: 'step'
      checklist: string
      step: number
      action: 'done' | 'skip' | 'failed'
      note?: string
      answer?: string
    }
  | { type: 'run'; checklist: string; step: number; fingerprint: string; confirmed: boolean }
  // The user asks to restart the app, or takes that back.
  | { type: 'restart'; want: 'ask' | 'cancel' }
  // The user holds all sessions, or lets them run again.
  | { type: 'holdAll'; on: boolean }
  // The user asks for a test alert, to see where alerts arrive.
  | { type: 'testAlert' }
  // What the user hands in as text: a feature request for a project, a
  // message to it, or a project they would like to have. Only the shape is
  // checked here; `requests.ts` holds the rules for each.
  | { type: 'request'; repo: string; text: string }
  | { type: 'message'; repo: string; text: string }
  | { type: 'newproject'; name: string; text: string }
  // The user takes an idea a session offered, or says not now. `ideas.ts`
  // holds the rules; only the shape is checked here.
  | { type: 'idea'; id: string; action: 'take' | 'notnow' }

const MAX_ID = 40
const PRIORITIES: readonly string[] = ['auto', 'first', 'hold']
// Typed text may be twice its stored limit: stray space is tidied away later.
const MAX_TYPED = 4000
const MAX_TYPED_NAME = 100
// GitHub is asked once a minute. Data older than this means refreshes are
// failing or the PC slept, and a merge must not be judged by it.
const MAX_DATA_AGE_MS = 120_000

// A test alert may go out once in this time, so that a button pressed many
// times cannot flood the phone.
const TEST_ALERT_EVERY_MS = 30_000

// A clock that went back counts as time passed: the button must never stay
// locked for good.
export const mayTestAlert = (lastAt: number | null, nowMs: number): boolean =>
  lastAt === null || nowMs < lastAt || nowMs - lastAt >= TEST_ALERT_EVERY_MS

// How long, in ms, until the next test alert click is taken; 0 when it is now.
export const testAlertWait = (lastAt: number | null, nowMs: number): number =>
  lastAt === null || mayTestAlert(lastAt, nowMs) ? 0 : lastAt + TEST_ALERT_EVERY_MS - nowMs

export const parseAction = (json: string): Action | null => {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return null
  }
  if (!isObject(value)) return null

  if (value.type === 'answer') {
    const answer = typeof value.answer === 'string' ? value.answer.trim() : ''
    const isValid =
      typeof value.id === 'string' && answer !== '' && answer.length <= MAX_ANSWER

    return isValid ? { type: 'answer', id: value.id as string, answer } : null
  }
  if (value.type === 'merge') {
    const isValid =
      typeof value.repo === 'string' &&
      typeof value.pr === 'number' &&
      Number.isInteger(value.pr) &&
      value.pr > 0 &&
      typeof value.headOid === 'string' &&
      value.headOid !== ''

    return isValid
      ? {
          type: 'merge',
          repo: value.repo as string,
          pr: value.pr as number,
          headOid: value.headOid as string,
        }
      : null
  }
  if (value.type === 'publish') {
    const isValid =
      typeof value.repo === 'string' &&
      value.repo !== '' &&
      typeof value.tag === 'string' &&
      value.tag !== '' &&
      value.tag.length <= MAX_TAG

    return isValid ? { type: 'publish', repo: value.repo as string, tag: value.tag as string } : null
  }
  if (value.type === 'step' || value.type === 'run') {
    const isPlaced =
      typeof value.checklist === 'string' &&
      value.checklist !== '' &&
      typeof value.step === 'number' &&
      Number.isInteger(value.step) &&
      value.step > 0
    if (!isPlaced) return null

    const at = { checklist: value.checklist as string, step: value.step as number }
    if (value.type === 'step') {
      if (value.action === 'skip') return { type: 'step', ...at, action: 'skip' }
      if (value.action === 'done') {
        if (value.answer === undefined) return { type: 'step', ...at, action: 'done' }
        if (typeof value.answer !== 'string' || value.answer.length > MAX_STEP_ANSWER) return null

        // Nothing typed is no answer: the rules then say whether the step needs one.
        const answer = value.answer.trim()

        return answer === ''
          ? { type: 'step', ...at, action: 'done' }
          : { type: 'step', ...at, action: 'done', answer }
      }
      if (value.action !== 'failed') return null
      if (value.note === undefined) return { type: 'step', ...at, action: 'failed' }
      if (typeof value.note !== 'string' || value.note.length > MAX_ANSWER) return null

      const note = value.note.trim()

      return note === ''
        ? { type: 'step', ...at, action: 'failed' }
        : { type: 'step', ...at, action: 'failed', note }
    }

    return typeof value.fingerprint === 'string' && value.fingerprint !== ''
      ? { type: 'run', ...at, fingerprint: value.fingerprint, confirmed: value.confirmed === true }
      : null
  }
  if (value.type === 'restart') {
    return value.want === 'ask' || value.want === 'cancel'
      ? { type: 'restart', want: value.want }
      : null
  }
  if (value.type === 'holdAll') {
    return typeof value.on === 'boolean' ? { type: 'holdAll', on: value.on } : null
  }
  if (value.type === 'testAlert') return { type: 'testAlert' }
  if (value.type === 'request' || value.type === 'message' || value.type === 'newproject') {
    const text = value.text
    if (typeof text !== 'string' || text === '' || text.length > MAX_TYPED) return null

    if (value.type === 'newproject') {
      const name = value.name

      return typeof name === 'string' && name !== '' && name.length <= MAX_TYPED_NAME
        ? { type: 'newproject', name, text }
        : null
    }

    return typeof value.repo === 'string' && value.repo !== ''
      ? { type: value.type, repo: value.repo, text }
      : null
  }
  if (value.type === 'idea') {
    const isValid =
      typeof value.id === 'string' &&
      value.id !== '' &&
      value.id.length <= MAX_ID &&
      (value.action === 'take' || value.action === 'notnow')

    return isValid
      ? { type: 'idea', id: value.id as string, action: value.action as 'take' | 'notnow' }
      : null
  }
  if (value.type === 'seen' || value.type === 'older') {
    return typeof value.repo === 'string' && value.repo !== ''
      ? { type: value.type, repo: value.repo }
      : null
  }
  if (value.type === 'priority') {
    const isValid =
      typeof value.repo === 'string' &&
      value.repo !== '' &&
      typeof value.value === 'string' &&
      PRIORITIES.includes(value.value)

    return isValid
      ? { type: 'priority', repo: value.repo as string, value: value.value as Priority }
      : null
  }

  return null
}

// Why a click is refused while the last read of a repo failed.
export const unknownPulls = (repo: string): string =>
  `GitHub did not answer for ${repo}, so its pull requests are not known right now.`

export const unknownReleases = (repo: string): string =>
  `GitHub did not answer for ${repo}, so its releases are not known right now.`

const TOO_OLD = "The dashboard's GitHub data is more than two minutes old. Wait for the next refresh and try again."

// GitHub data too old to act on: none yet, read too long ago, or read at a
// time after now. A clock that went back leaves its age unknown, and it may
// be far older than it looks.
const isTooOld = (githubAt: number | null, now: number): boolean =>
  githubAt === null || now < githubAt || now - githubAt > MAX_DATA_AGE_MS

// A refusal that only the state of the dashboard's GitHub data gave carries
// isTransient: the next good read makes it untrue, and it goes then.
type Refused = { ok: false; reason: string; isTransient?: true }

// May this pull request be merged right now, judged by the dashboard's own
// latest GitHub data? The page only shows a button for one that may, but a
// click can arrive after the pull request has changed, or from something
// other than the page.
export const mergeCheck = (
  plan: Plan,
  repos: Record<string, RepoData>,
  repo: string,
  pr: number,
  // The commit the page showed when the user confirmed the merge.
  shownOid: string,
  githubAt: number | null,
  now: number,
  mergedPrs: string[] = [],
):
  | { ok: true; owner: string; method: MergeMethod; title: string; headOid: string }
  | Refused => {
  const data = repos[repo]
  if (!plan.projects.some(project => project.repo === repo) || data === undefined) {
    return { ok: false, reason: `${repo} is not a project in the plan.` }
  }
  if (data.error) return { ok: false, reason: unknownPulls(repo), isTransient: true }
  if (isTooOld(githubAt, now)) return { ok: false, reason: TOO_OLD, isTransient: true }
  const found = data.prs.find(one => one.number === pr && one.state === 'OPEN')
  if (!found) return { ok: false, reason: `${repo} #${pr} is not an open pull request any more.` }
  if (found.isDraft) return { ok: false, reason: `${repo} #${pr} is still a draft.` }
  if (found.isCrossRepository) {
    return {
      ok: false,
      reason: `${repo} #${pr} comes from another repository and cannot be merged from the dashboard.`,
    }
  }
  if (found.mergeable === false) return { ok: false, reason: `${repo} #${pr} has conflicts.` }
  // Only one the page shows: each open one stands there with its commit and
  // its ready lines. One merged from here a moment ago is not among them.
  if (!openPrs(repo, data, mergedPrs).some(one => one.number === pr)) {
    return { ok: false, reason: `${repo} #${pr} is not a pull request the dashboard shows.` }
  }
  // The confirm box described one commit: its checks, its review. A push
  // since then means the user would merge something the box did not show.
  if (found.headOid !== shownOid) {
    return {
      ok: false,
      reason: `${repo} #${pr} has a new commit since the page showed it. Look at the card again before you merge.`,
    }
  }

  return {
    ok: true,
    owner: plan.owner,
    method: data.mergeMethod,
    title: found.title,
    headOid: found.headOid,
  }
}

// May this drafted release be published right now, judged by the dashboard's
// own latest GitHub data? Asked for the same reasons as for a merge. No
// reason repeats the tag the click carried unless it is GitHub's own.
export const publishCheck = (
  plan: Plan,
  repos: Record<string, RepoData>,
  repo: string,
  // The tag the page showed when the user confirmed.
  tag: string,
  githubAt: number | null,
  now: number,
  published: string[] = [],
): { ok: true; owner: string; target?: string } | Refused => {
  const data = repos[repo]
  if (!plan.projects.some(project => project.repo === repo) || data === undefined) {
    return { ok: false, reason: `${repo} is not a project in the plan.` }
  }
  if (data.error) return { ok: false, reason: unknownReleases(repo), isTransient: true }
  if (isTooOld(githubAt, now)) return { ok: false, reason: TOO_OLD, isTransient: true }
  // Only the one the card shows, with the checks it showed as passed.
  const draft = shownDraft(repo, data, published)
  if (draft === null || draft.tagName !== tag) {
    return {
      ok: false,
      reason: `The drafted release of ${repo} that the page showed is not there any more.`,
    }
  }
  // A draft without a tag is published only at the commit that was checked.
  if (draft.checks !== 'SUCCESS' || (draft.hasTag === false && draft.oid === undefined)) {
    return {
      ok: false,
      reason: `The checks of ${repo} ${tag} have not passed, so it is not published from here.`,
    }
  }

  return draft.hasTag === false
    ? { ok: true, owner: plan.owner, target: draft.oid }
    : { ok: true, owner: plan.owner }
}
