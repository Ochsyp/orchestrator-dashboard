// Is a pull request ready to merge? Four parts must hold: its checks pass
// (or the repository has none to run), its review found nothing blocking, it
// changes CHANGELOG.md, and its privacy check is clean. Review and privacy
// are reported by the orchestrator for one commit; a result for any other
// commit counts as missing, because the code it judged is no longer what
// would be merged. While the orchestrator says it waits for something else,
// that is a fifth part that does not hold.

import type { Changelog, CheckStart, Pr, PrWait, Ready, ReadyPart, ReadyReport } from '../types'

// Dependabot's pull requests carry no changelog entry, by the user's rule.
const DEPENDABOT = /^(app\/)?dependabot(\[bot\])?$/

export const isDependabot = (author: string): boolean => DEPENDABOT.test(author)

// What is kept per pull request (review and privacy results, the changelog
// lookup) is kept under this key.
export const prKey = (repo: string, pr: number): string => `${repo}#${pr}`

// The entry held for one pull request: under its own key, or under the bare
// project name, where a store written before each pull request had its own
// entry holds it. Either way it must be about this pull request.
export const entryFor = <Entry extends { pr: number }>(
  held: Record<string, Entry> | undefined,
  repo: string,
  pr: number,
): Entry | undefined => {
  const own = held?.[prKey(repo, pr)]
  if (own !== undefined) return own.pr === pr ? own : undefined

  const old = held?.[repo]

  return old !== undefined && old.pr === pr ? old : undefined
}

type Shown = Pick<Pr, 'number' | 'headOid' | 'checks' | 'author' | 'hasChecks'>

const NOT_STARTED = 'not started by GitHub'

// The words a status may use only for a pull request that can be merged
// with one click: the user reads them as "one click and it is done". A
// status that says the opposite ("not ready to merge", "almost ready ...")
// does not count.
const READY_WORDS = /(?<!\b(?:not|never|almost|nearly|isn't|aren't|wasn't)\s+)\bready\s+(?:to|for)\s+(?:be\s+)?merg/i

// The name of the ready part that says what a pull request waits for. Other
// code tells that part by it, so it is named once.
export const WAITS_FOR = 'Waits for'

export const saysReadyToMerge = (text: string): boolean => READY_WORDS.test(text)

// True when GitHub reports the checks as failed and it is known, for this
// commit, that none of their jobs ran a step. Such checks did not fail:
// nothing was tested, and nothing in the code can fix it.
const isUnstarted = (pr: Shown, start: CheckStart | undefined): boolean =>
  (pr.checks === 'FAILURE' || pr.checks === 'ERROR') &&
  start !== undefined &&
  start.pr === pr.number &&
  start.headOid === pr.headOid &&
  !start.hasStarted

// True while GitHub still has checks of the pull request queued or in
// progress, the same "still running" its ready line shows. Checks it never
// started are not on their way, whatever the rollup says.
export const areChecksRunning = (pr: Shown, start: CheckStart | undefined): boolean =>
  (pr.checks === 'PENDING' || pr.checks === 'EXPECTED') && !isUnstarted(pr, start)

// True when GitHub lists no checks for the pull request and never will:
// nothing in the repository runs checks, and the files looked up at this
// commit add no workflow. Anything not known keeps it false, since checks that have not
// started yet look just the same.
const hasNoChecksToRun = (pr: Shown, found: Changelog | undefined): boolean =>
  pr.checks === null &&
  pr.hasChecks === false &&
  found !== undefined &&
  found.pr === pr.number &&
  found.headOid === pr.headOid &&
  found.touchesWorkflows === false

const checksPart = (pr: Shown, start: CheckStart | undefined, found: Changelog | undefined): ReadyPart => {
  if (pr.checks === 'SUCCESS') return { name: 'Checks', state: 'ok', text: 'pass' }
  if (hasNoChecksToRun(pr, found)) return { name: 'Checks', state: 'ok', text: 'this repository has none' }
  if (isUnstarted(pr, start)) return { name: 'Checks', state: 'missing', text: NOT_STARTED }
  if (pr.checks === 'FAILURE' || pr.checks === 'ERROR') {
    return { name: 'Checks', state: 'failed', text: 'failing' }
  }

  return {
    name: 'Checks',
    state: 'missing',
    text: pr.checks === null ? 'none ran' : 'still running',
  }
}

const changelogPart = (pr: Shown, found: Changelog | undefined): ReadyPart => {
  if (DEPENDABOT.test(pr.author)) {
    return { name: 'Changelog', state: 'ok', text: 'not needed for Dependabot' }
  }
  if (found === undefined || found.pr !== pr.number || found.headOid !== pr.headOid) {
    return { name: 'Changelog', state: 'missing', text: 'not looked up yet' }
  }

  return found.has
    ? { name: 'Changelog', state: 'ok', text: 'entry present' }
    : { name: 'Changelog', state: 'failed', text: 'CHANGELOG.md is not changed' }
}

// True when the checks are the one thing missing, and only because GitHub
// never started them: review, changelog and privacy hold. The page then
// offers "Merge without checks", and the card is the user's turn.
export const isOnlyUnchecked = (ready: Ready | null | undefined): boolean =>
  ready?.isNotStarted === true &&
  ready.parts.every(part => part.name === 'Checks' || part.state === 'ok')

// `wait` is what the orchestrator said the pull request waits for. While
// one is set it is a fifth part, never ok, after the other four.
export const readyOf = (
  pr: Shown,
  report: ReadyReport | undefined,
  changelog: Changelog | undefined,
  start?: CheckStart,
  wait?: PrWait,
): Ready => {
  const said =
    report !== undefined && report.pr === pr.number && report.headOid === pr.headOid
      ? report
      : null
  const review: ReadyPart =
    said?.review === 'clean'
      ? { name: 'Review', state: 'ok', text: 'no blocking findings' }
      : said?.review === 'blocking'
        ? { name: 'Review', state: 'failed', text: 'blocking findings' }
        : { name: 'Review', state: 'missing', text: 'not reviewed at this commit' }
  const privacy: ReadyPart =
    said?.privacy === 'clean'
      ? { name: 'Privacy', state: 'ok', text: 'clean' }
      : said?.privacy === 'findings'
        ? { name: 'Privacy', state: 'failed', text: 'findings' }
        : { name: 'Privacy', state: 'missing', text: 'not checked at this commit' }
  const waits: ReadyPart[] =
    wait !== undefined && wait.pr === pr.number
      ? [{ name: WAITS_FOR, state: 'missing', text: wait.reason }]
      : []
  const parts = [checksPart(pr, start, changelog), review, changelogPart(pr, changelog), privacy, ...waits]

  return {
    parts,
    isReady: parts.every(part => part.state === 'ok'),
    ...(isUnstarted(pr, start) ? { isNotStarted: true as const } : {}),
  }
}
