// What a card's badge says, worked out from what is known about the project
// and not from what anyone called it. The orchestrator's report still gives
// the sentence on the card; the badge follows the facts, so a report that
// was never taken back cannot leave "Working" on a project nobody works on.

import type { BadgeKind, StatusKind } from '../types'

export type BadgeFacts = {
  // Something of the project waits for the user: an open question, hand
  // work, a pull request that can be merged, a release that can be published,
  // or the orchestrator's fresh word that it is the user's turn.
  isYours: boolean
  // The user holds the project back, or every session.
  isHeld: boolean
  // The orchestrator's report while it is fresh; null without one.
  report: { state: StatusKind; at: number; isWaiting: boolean } | null
  // The project's session as the app last showed it, with when that list was
  // read; null when no list was ever handed in. A list that names no session
  // for the project gives `isRunning` false. `isFresh` says whether the list
  // can still be believed when it calls a session running: one read long
  // ago, or taken back from before a start of the dashboard, cannot.
  session: { isRunning: boolean; at: number; isFresh: boolean } | null
  // A pull request needs a fix, when no fresh report says otherwise. That
  // GitHub did not answer is no problem of the project.
  hasProblem: boolean
  // GitHub has told nothing about the project yet, so its plan's state is
  // not known.
  isUnread: boolean
  // The plan leaves nothing to do now: the next open step, or every one,
  // waits for a step of another project.
  isBlocked: boolean
  // An open pull request waits for something the orchestrator named (its
  // waitsFor, such as "the stick check"), until that wait is lifted or the
  // pull request closes.
  isPrWaiting: boolean
  // Hand work of the project waits for another list to be finished first.
  areStepsWaiting?: boolean
  // Every step of the plan is merged and no pull request is left open. The
  // plan's final check (a step with `verify`) need not be: it is no work left.
  isFinished: boolean
  // Every step is done, the final check too. Read only when finished.
  isVerified: boolean
  // GitHub still runs checks on an open pull request of the project.
  areChecksRunning: boolean
}

// Does a session work on the project? Two sources can say: the orchestrator's
// report and the app's session list. Where they disagree, the newer word
// wins: a report made after the list was read knows of a session started
// since, and a list read after the report knows that it has ended.
//
// The two words of a list do not age alike. "Not running" ends an older
// report for good: that report was about a turn which had ended by the time
// the list was read. "Running" is believed only while the list is fresh,
// because a session can end at any moment; from an old list it leaves the
// question to the report.
export const isSessionWorking = (
  report: BadgeFacts['report'],
  session: BadgeFacts['session'],
): boolean => {
  const isReported = report?.state === 'working'
  if (session === null) return isReported
  if (report === null) return session.isRunning && session.isFresh
  if (session.at < report.at) return isReported
  if (!session.isRunning) return false

  return session.isFresh || isReported
}

// The order is what the user needs to see first: that something waits for
// them, then that they hold the project, then who works on it, then what
// keeps it from going on, then that GitHub still checks its work.
export const badgeOf = (facts: BadgeFacts): BadgeKind => {
  if (facts.isYours) return 'you'
  if (facts.isHeld) return 'hold'
  // A session that waits for its own long run has ended its turn, so the
  // app shows it as idle; the report is what knows that it waits.
  if (facts.report?.state === 'working' && facts.report.isWaiting) return 'waiting'
  if (isSessionWorking(facts.report, facts.session)) return 'working'
  // A wait the plan knows, one the orchestrator reported because the plan
  // cannot know it (a decision, a date), one a pull request waits for, or
  // hand work that waits for another list.
  // Either way nobody can do anything about it now, which "Idle" would not
  // say. It comes before running checks: they end, the wait does not.
  if (facts.isBlocked || facts.isPrWaiting || facts.areStepsWaiting === true || facts.report?.state === 'blocked') {
    return 'blocked'
  }
  // The session has ended its turn, but GitHub is still at work on the pull
  // request: "Idle" would say nothing happens. It holds no slot.
  if (facts.areChecksRunning) return 'checks'

  if (facts.hasProblem) return 'error'

  // Before the plan's own words: with nothing read they would be guesses.
  if (facts.isUnread) return 'unread'

  // Nothing is left to do, which is not the same as having nothing to do now.
  if (!facts.isFinished) return 'idle'

  // A plan whose final check has been done says so: it was looked over since.
  return facts.isVerified ? 'verified' : 'finished'
}
