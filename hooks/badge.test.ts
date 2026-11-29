import { expect, test } from 'claude-code/testing'

import { badgeOf, isSessionWorking } from './badge'
import type { BadgeFacts } from './badge'

const NOW = 50_000_000

const facts = (part: Partial<BadgeFacts> = {}): BadgeFacts => ({
  isYours: false,
  isHeld: false,
  report: null,
  session: null,
  hasProblem: false,
  isUnread: false,
  isBlocked: false,
  isPrWaiting: false,
  isFinished: false,
  isVerified: false,
  areChecksRunning: false,
  ...part,
})
const report = (state: 'working' | 'you' | 'idle' | 'error' | 'blocked', at = NOW, isWaiting = false) => ({
  state,
  at,
  isWaiting,
})
// A list that can still be believed, unless the test says it is old.
const session = (isRunning: boolean, at = NOW, isFresh = true) => ({ isRunning, at, isFresh })

test('with nothing known a project is idle', () => {
  expect(badgeOf(facts())).toBe('idle')
})

test('a session works when the only word there is says so', () => {
  // Only the report is known.
  expect(isSessionWorking(report('working'), null)).toBe(true)
  expect(isSessionWorking(report('idle'), null)).toBe(false)
  expect(isSessionWorking(report('you'), null)).toBe(false)
  // Only the app's list is known.
  expect(isSessionWorking(null, session(true))).toBe(true)
  expect(isSessionWorking(null, session(false))).toBe(false)
  expect(isSessionWorking(null, null)).toBe(false)
})

test('where the report and the list disagree, the newer word wins', () => {
  // Reported as working, but a list read later shows the session idle: it has ended.
  expect(isSessionWorking(report('working', NOW - 60_000), session(false, NOW))).toBe(false)
  // The list shows it idle, but a report made later says working: started since.
  expect(isSessionWorking(report('working', NOW), session(false, NOW - 60_000))).toBe(true)
  // The list shows it running, but a later report says idle: its turn has ended.
  expect(isSessionWorking(report('idle', NOW), session(true, NOW - 60_000))).toBe(false)
  // Reported idle, and a list read later shows it running: it was started.
  expect(isSessionWorking(report('idle', NOW - 60_000), session(true, NOW))).toBe(true)
  // Read at the same moment: the app's own list is taken.
  expect(isSessionWorking(report('working', NOW), session(false, NOW))).toBe(false)
})

test('"not running" from a list ends an older report for good, however old the list gets', () => {
  // The list was read after the report and showed the session idle. Hours
  // later the list is old, and the report must not come back as "Working".
  expect(isSessionWorking(report('working', NOW - 60_000), session(false, NOW, false))).toBe(false)
})

test('"running" from an old list is not believed by itself, but it does not end a report either', () => {
  // Nothing but an old list: a session can have ended long ago.
  expect(isSessionWorking(null, session(true, NOW, false))).toBe(false)
  // An old list that showed it running, and an older report that says working: the report stands.
  expect(isSessionWorking(report('working', NOW - 60_000), session(true, NOW, false))).toBe(true)
  // The same old list beside a report that says idle: nothing says it works.
  expect(isSessionWorking(report('idle', NOW - 60_000), session(true, NOW, false))).toBe(false)
})

test('"Working" needs a session that works: a pull request that is merely open does not give it', () => {
  // Nobody reported anything and the app shows the session idle.
  expect(badgeOf(facts({ session: session(false) }))).toBe('idle')
  expect(badgeOf(facts({ session: session(true) }))).toBe('working')
  expect(badgeOf(facts({ report: report('working') }))).toBe('working')
})

test('what waits for the user comes before everything else', () => {
  expect(badgeOf(facts({ isYours: true }))).toBe('you')
  expect(badgeOf(facts({ isYours: true, isHeld: true }))).toBe('you')
  expect(badgeOf(facts({ isYours: true, session: session(true), report: report('working') }))).toBe('you')
  expect(badgeOf(facts({ isYours: true, hasProblem: true }))).toBe('you')
})

test('a project the user holds reads as held, whatever was reported before', () => {
  expect(badgeOf(facts({ isHeld: true }))).toBe('hold')
  expect(badgeOf(facts({ isHeld: true, report: report('working'), session: session(true) }))).toBe('hold')
  expect(badgeOf(facts({ isHeld: true, hasProblem: true }))).toBe('hold')
})

test('a session that waits for its own run reads as waiting, although the app shows it idle', () => {
  const waiting = report('working', NOW - 60_000, true)

  expect(badgeOf(facts({ report: waiting, session: session(false, NOW) }))).toBe('waiting')
  expect(badgeOf(facts({ report: waiting }))).toBe('waiting')
  // Waiting is said of a working session only.
  expect(badgeOf(facts({ report: report('idle', NOW, true) }))).toBe('idle')
})

test('a problem shows only when nobody works on it and nothing waits', () => {
  expect(badgeOf(facts({ hasProblem: true }))).toBe('error')
  expect(badgeOf(facts({ hasProblem: true, session: session(false) }))).toBe('error')
  // A session is at it: that is what the badge says.
  expect(badgeOf(facts({ hasProblem: true, session: session(true) }))).toBe('working')
})

test('a project that cannot go on because it waits for something else says so, from the plan or a report', () => {
  // The plan: every open step waits for a step of another project.
  expect(badgeOf(facts({ isBlocked: true }))).toBe('blocked')
  // The report: a wait the plan cannot know, such as a decision or a date.
  expect(badgeOf(facts({ report: report('blocked') }))).toBe('blocked')
  // What it waits for is said before a problem, which the line still names.
  expect(badgeOf(facts({ isBlocked: true, hasProblem: true }))).toBe('blocked')
  // A reported idle stays idle.
  expect(badgeOf(facts({ report: report('idle') }))).toBe('idle')
})

test('a pull request that waits for something named reads as waiting, also while its checks run', () => {
  expect(badgeOf(facts({ isPrWaiting: true }))).toBe('blocked')
  expect(badgeOf(facts({ isPrWaiting: true, areChecksRunning: true }))).toBe('blocked')
  // The user's turn, a hold and a session at work still come first.
  expect(badgeOf(facts({ isPrWaiting: true, isYours: true }))).toBe('you')
  expect(badgeOf(facts({ isPrWaiting: true, isHeld: true }))).toBe('hold')
  expect(badgeOf(facts({ isPrWaiting: true, session: session(true) }))).toBe('working')
})

test('a blocked project gives way to what matters more: the user, a hold, a session that works', () => {
  for (const blocked of [{ isBlocked: true }, { report: report('blocked', NOW - 60_000) }]) {
    expect(badgeOf(facts({ ...blocked, isYours: true }))).toBe('you')
    expect(badgeOf(facts({ ...blocked, isHeld: true }))).toBe('hold')
    // A session was started after the report: the list read since shows it running.
    expect(badgeOf(facts({ ...blocked, session: session(true, NOW) }))).toBe('working')
  }
  // A list read before the report does not undo it.
  expect(badgeOf(facts({ report: report('blocked', NOW), session: session(true, NOW - 60_000) }))).toBe('blocked')
  // A blocked report is not a working one.
  expect(isSessionWorking(report('blocked'), null)).toBe(false)
})

test('a project whose plan is complete says so, but only when nothing else is to be said', () => {
  expect(badgeOf(facts({ isFinished: true }))).toBe('finished')
  // A reported idle does not take it back.
  expect(badgeOf(facts({ isFinished: true, report: report('idle') }))).toBe('finished')
  // What waits for the user, a hold, a session at work, a wait or a problem come first.
  expect(badgeOf(facts({ isFinished: true, isYours: true }))).toBe('you')
  expect(badgeOf(facts({ isFinished: true, isHeld: true }))).toBe('hold')
  expect(badgeOf(facts({ isFinished: true, session: session(true) }))).toBe('working')
  expect(badgeOf(facts({ isFinished: true, report: report('blocked') }))).toBe('blocked')
  expect(badgeOf(facts({ isFinished: true, hasProblem: true }))).toBe('error')
})

test('checks that still run on an open pull request read as such, not as idle or complete', () => {
  expect(badgeOf(facts({ areChecksRunning: true }))).toBe('checks')
  expect(badgeOf(facts({ areChecksRunning: true, session: session(false) }))).toBe('checks')
  expect(badgeOf(facts({ areChecksRunning: true, isFinished: true }))).toBe('checks')
  // GitHub is at it, so a problem the line names can wait for the result.
  expect(badgeOf(facts({ areChecksRunning: true, hasProblem: true }))).toBe('checks')
  // What waits for the user, a hold, a session at work and a wait come first.
  expect(badgeOf(facts({ areChecksRunning: true, isYours: true }))).toBe('you')
  expect(badgeOf(facts({ areChecksRunning: true, isHeld: true }))).toBe('hold')
  expect(badgeOf(facts({ areChecksRunning: true, report: report('working', NOW, true) }))).toBe('waiting')
  expect(badgeOf(facts({ areChecksRunning: true, session: session(true) }))).toBe('working')
  expect(badgeOf(facts({ areChecksRunning: true, isBlocked: true }))).toBe('blocked')
  expect(badgeOf(facts({ areChecksRunning: true, report: report('blocked') }))).toBe('blocked')
})

test('a complete plan whose final check is done too reads as verified, after everything else', () => {
  expect(badgeOf(facts({ isFinished: true, isVerified: true }))).toBe('verified')
  // Only the final check left: the plan is complete, not verified.
  expect(badgeOf(facts({ isFinished: true }))).toBe('finished')
  // A pull request left open keeps a verified plan from reading as done.
  expect(badgeOf(facts({ isVerified: true }))).toBe('idle')
  // What waits for the user, a hold, a session at work, a wait, checks or a problem come first.
  expect(badgeOf(facts({ isFinished: true, isVerified: true, isYours: true }))).toBe('you')
  expect(badgeOf(facts({ isFinished: true, isVerified: true, isHeld: true }))).toBe('hold')
  expect(badgeOf(facts({ isFinished: true, isVerified: true, session: session(true) }))).toBe('working')
  expect(badgeOf(facts({ isFinished: true, isVerified: true, report: report('blocked') }))).toBe('blocked')
  expect(badgeOf(facts({ isFinished: true, isVerified: true, areChecksRunning: true }))).toBe('checks')
  expect(badgeOf(facts({ isFinished: true, isVerified: true, hasProblem: true }))).toBe('error')
})

test('a project GitHub has told nothing about yet reads as not read, unless something is known', () => {
  expect(badgeOf(facts({ isUnread: true }))).toBe('unread')
  expect(badgeOf(facts({ isUnread: true, isFinished: true, isVerified: true }))).toBe('unread')
  expect(badgeOf(facts({ isUnread: true, isYours: true }))).toBe('you')
  expect(badgeOf(facts({ isUnread: true, isHeld: true }))).toBe('hold')
  expect(badgeOf(facts({ isUnread: true, session: session(true) }))).toBe('working')
  expect(badgeOf(facts({ isUnread: true, report: report('blocked') }))).toBe('blocked')
  expect(badgeOf(facts({ isUnread: true, hasProblem: true }))).toBe('error')
})
