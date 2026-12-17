import { expect, test } from 'claude-code/testing'

import type { SessionsReport } from '../types'
import { RESTART_LIST_MS, askRestart, markRestart, noteRestartWork, restartBand, restoreRestart, workingAtClick } from './restart'
import type { RestartFacts } from './restart'

const REPOS = ['alpha', 'beta', 'gamma']
const NOW = Date.parse('2026-11-13T12:00:00Z')
const MIN = 60_000

// The app's sessions as the orchestrator handed them in at `at`: the
// projects named run, every other project of the plan is idle.
const listAt = (at: number, running: string[] = []): SessionsReport => ({
  at,
  sessions: REPOS.map(project => ({
    project,
    title: `${project}: work`,
    state: running.includes(project) ? ('running' as const) : ('idle' as const),
    lastActivityAt: at,
  })),
})
// What the page knows at `now`: no report and no session list unless given.
const facts = (part: Partial<RestartFacts> = {}): RestartFacts => ({
  now: NOW,
  repos: REPOS,
  reports: {},
  sessions: null,
  ...part,
})
const working = (at: number) => ({ state: 'working', at })

test('a restart request lists the projects that are working, each as asked', () => {
  const asked = askRestart(null, ['alpha', 'beta'], NOW)

  expect(asked.isNew).toBe(true)
  expect(asked.held).toEqual({
    askedAt: NOW,
    projects: {
      alpha: { state: 'asked', text: null, at: NOW },
      beta: { state: 'asked', text: null, at: NOW },
    },
  })
})

test('a second request while one is open changes nothing', () => {
  const first = askRestart(null, ['alpha'], NOW)
  const second = askRestart(first.held, ['alpha', 'beta'], NOW + 5000)

  expect(second.isNew).toBe(false)
  expect(second.held).toEqual(first.held)
})

test('nothing reads safe before the orchestrator has taken the request, even with nothing working', () => {
  const asked = askRestart(null, [], NOW).held

  // The message may still wait behind a turn of the orchestrator.
  expect(restartBand(asked, facts({ sessions: listAt(NOW + 10) }))).toEqual({
    title: 'Restart asked: the orchestrator has not taken the request yet. Do not restart yet.',
    isSafe: false,
    lines: [],
  })
  expect(restartBand({ ...asked, toldAt: NOW + 5 }, facts({ now: NOW + 20, sessions: listAt(NOW + 10) }))).toEqual({
    title: 'Safe to restart now',
    isSafe: true,
    lines: [],
  })
})

test('without a session list handed in after the request was taken, the band cannot tell and never reads safe', () => {
  const asked = { ...askRestart(null, [], NOW).held, toldAt: NOW + 5 }
  const cannot = {
    title: 'Cannot tell yet whether sessions work: waiting for a fresh session list. Do not restart yet.',
    isSafe: false,
    lines: [],
  }

  // No list at all, one from before the request was taken, and one taken
  // back from the store at a start of the dashboard.
  expect(restartBand(asked, facts())).toEqual(cannot)
  expect(restartBand(asked, facts({ sessions: listAt(NOW) }))).toEqual(cannot)
  expect(restartBand(asked, facts({ now: NOW + 20, sessions: { ...listAt(NOW + 10), wasRestored: true } }))).toEqual(cannot)
})

test('a session list is fresh for five minutes, then the band cannot tell again', () => {
  const asked = { ...askRestart(null, [], NOW).held, toldAt: NOW + 5 }
  const list = listAt(NOW + 10)

  expect(RESTART_LIST_MS).toBe(5 * MIN)
  expect(restartBand(asked, facts({ now: NOW + 10 + 5 * MIN, sessions: list }))?.isSafe).toBe(true)
  expect(restartBand(asked, facts({ now: NOW + 11 + 5 * MIN, sessions: list }))).toMatchObject({
    title: 'Cannot tell yet whether sessions work: waiting for a fresh session list. Do not restart yet.',
    isSafe: false,
  })
})

test('the list must come after the last answer: one from before it says nothing about a session that started again', () => {
  const asked = { ...askRestart(null, ['alpha'], NOW).held, toldAt: NOW }
  const saved = markRestart({ project: 'alpha', saved: 'Pushed.' }, asked, REPOS, NOW + 2 * MIN)
  if ('error' in saved) throw new Error(saved.error)

  expect(restartBand(saved.held, facts({ now: NOW + 3 * MIN, sessions: listAt(NOW + MIN) }))).toMatchObject({
    title: 'Cannot tell yet whether sessions work: waiting for a fresh session list. Do not restart yet.',
    isSafe: false,
  })
  expect(restartBand(saved.held, facts({ now: NOW + 3 * MIN, sessions: listAt(NOW + 3 * MIN) }))).toMatchObject({
    title: 'Safe to restart now',
    isSafe: true,
  })
})

test('a session that starts again after it saved, with no word from anyone, keeps the page from reading safe', () => {
  // Such as the app's own Auto-fix, which wakes a session on a failed check.
  const asked = { ...askRestart(null, ['alpha', 'beta'], NOW).held, toldAt: NOW }
  const one = markRestart({ project: 'alpha', saved: 'Pushed.' }, asked, REPOS, NOW + MIN)
  if ('error' in one) throw new Error(one.error)
  const all = markRestart({ project: 'beta', stopped: 'Not running.' }, one.held, REPOS, NOW + 2 * MIN)
  if ('error' in all) throw new Error(all.error)
  const later = NOW + 3 * MIN

  expect(restartBand(all.held, facts({ now: later, sessions: listAt(later, ['alpha']) }))).toEqual({
    title: 'Do not restart: 1 session started work after the request.',
    isSafe: false,
    lines: [
      { project: 'alpha', state: 'asked', text: 'started again after it saved' },
      { project: 'beta', state: 'stopped', text: 'Not running.' },
    ],
  })
  // A report after the mark says the same, whatever the list says.
  expect(
    restartBand(all.held, facts({ now: later, sessions: listAt(later), reports: { beta: working(later) } }))?.lines[1],
  ).toEqual({ project: 'beta', state: 'asked', text: 'started again after it was marked as stopped' })
  // A report from before the mark is what the session said before it saved.
  expect(
    restartBand(all.held, facts({ now: later, sessions: listAt(later), reports: { alpha: working(NOW) } })),
  ).toMatchObject({ title: 'Safe to restart now', isSafe: true })
})

test('a project seen at work after its mark, or without one, stays asked until a new mark, also when a later list shows it idle', () => {
  // Idle is not saved: the session may have left its work half done.
  const asked = { ...askRestart(null, ['alpha'], NOW).held, toldAt: NOW }
  const saved = markRestart({ project: 'alpha', saved: 'Pushed.' }, asked, REPOS, NOW + MIN)
  if ('error' in saved) throw new Error(saved.error)
  const at = NOW + 2 * MIN

  const seen = noteRestartWork(saved.held, facts({ now: at, sessions: listAt(at, ['alpha', 'beta']) }))

  expect(seen?.projects).toEqual({
    alpha: { state: 'asked', text: 'started again after it saved', at },
    beta: { state: 'asked', text: 'started working after the request', at },
  })
  const idle = facts({ now: NOW + 3 * MIN, sessions: listAt(NOW + 3 * MIN) })
  expect(noteRestartWork(seen, idle)).toBe(seen)
  expect(restartBand(seen, idle)).toEqual({
    title: 'Do not restart: 2 sessions started work after the request.',
    isSafe: false,
    lines: [
      { project: 'alpha', state: 'asked', text: 'started again after it saved' },
      { project: 'beta', state: 'asked', text: 'started working after the request' },
    ],
  })

  // A new mark for each, and a fresh list after them: safe.
  const one = markRestart({ project: 'alpha', saved: 'Fix pushed.' }, seen, REPOS, NOW + 4 * MIN)
  if ('error' in one) throw new Error(one.error)
  const both = markRestart({ project: 'beta', stopped: 'Not running.' }, one.held, REPOS, NOW + 4 * MIN)
  if ('error' in both) throw new Error(both.error)
  expect(restartBand(both.held, facts({ now: NOW + 5 * MIN, sessions: listAt(NOW + 5 * MIN) }))).toMatchObject({
    title: 'Safe to restart now',
    isSafe: true,
  })
})

test('noting work changes nothing when nobody was seen at work, without a request, or once the app is back', () => {
  const asked = { ...askRestart(null, [], NOW).held, toldAt: NOW }
  const busy = facts({ now: NOW + MIN, sessions: listAt(NOW + MIN, ['alpha']) })

  expect(noteRestartWork(asked, facts({ now: NOW + MIN, sessions: listAt(NOW + MIN) }))).toBe(asked)
  expect(noteRestartWork(null, busy)).toBe(null)
  const back = { ...asked, restartedAt: NOW + 30_000 }
  expect(noteRestartWork(back, busy)).toBe(back)
})

test('a project that starts working after the request keeps the page from reading safe', () => {
  const asked = { ...askRestart(null, ['alpha'], NOW).held, toldAt: NOW }
  const saved = markRestart({ project: 'alpha', saved: 'Pushed.' }, asked, REPOS, NOW)
  if ('error' in saved) throw new Error(saved.error)
  const later = NOW + MIN

  expect(restartBand(saved.held, facts({ now: later, sessions: listAt(later) }))).toMatchObject({ isSafe: true })
  // Seen in the session list, or reported working by the orchestrator.
  for (const seen of [{ sessions: listAt(later, ['beta']) }, { sessions: listAt(later - 10), reports: { beta: working(later - 5) } }]) {
    expect(restartBand(saved.held, facts({ now: later, ...seen }))).toEqual({
      title: 'Do not restart: 1 session started work after the request.',
      isSafe: false,
      lines: [
        { project: 'alpha', state: 'saved', text: 'Pushed.' },
        { project: 'beta', state: 'asked', text: 'started working after the request' },
      ],
    })
  }
  // Marked in its turn, it counts like the others.
  const both = markRestart({ project: 'beta', saved: 'Pushed too.' }, saved.held, REPOS, later + 1)
  if ('error' in both) throw new Error(both.error)
  expect(restartBand(both.held, facts({ now: later + 2, sessions: listAt(later + 2) }))?.isSafe).toBe(true)
})

test('a session without a project, such as the orchestrator itself, does not keep the page from reading safe', () => {
  const asked = { ...askRestart(null, [], NOW).held, toldAt: NOW }
  const list = listAt(NOW + 1)
  const withOwn = { ...list, sessions: [...list.sessions, { project: null, title: 'Orchestrator', state: 'running' as const, lastActivityAt: NOW }] }

  expect(restartBand(asked, facts({ now: NOW + 2, sessions: withOwn }))?.isSafe).toBe(true)
})

test('the click asks every project that works by the rule of its badge: a report, or a fresh session list', () => {
  const list = listAt(NOW - MIN, ['beta'])

  expect(workingAtClick(facts({ reports: { alpha: working(NOW - 30_000) }, sessions: list }))).toEqual(['alpha', 'beta'])
  // A list newer than the report that shows the session idle ends it.
  expect(workingAtClick(facts({ reports: { alpha: working(NOW - 2 * MIN) }, sessions: listAt(NOW - MIN) }))).toEqual([])
  // A list older than half an hour is not believed when it says running.
  expect(workingAtClick(facts({ sessions: listAt(NOW - 31 * MIN, ['gamma']) }))).toEqual([])
  expect(workingAtClick(facts({ reports: { alpha: { state: 'idle', at: NOW } } }))).toEqual([])
})

test('a request from the store is taken back only when it is whole', () => {
  const good = { askedAt: NOW, toldAt: NOW, projects: { alpha: { state: 'saved', text: 'Pushed.', at: NOW } } }

  expect(restoreRestart(good)).toEqual(good)
  expect(restoreRestart(null)).toBeNull()
  expect(restoreRestart('junk')).toBeNull()
  expect(restoreRestart({ askedAt: 'x', projects: {} })).toBeNull()
  expect(restoreRestart({ askedAt: NOW, projects: { alpha: null } })).toBeNull()
  expect(restoreRestart({ askedAt: NOW, projects: { alpha: { state: 'gone', text: null, at: NOW } } })).toBeNull()
})

test('the orchestrator marks a project as saved or stopped, with a line on where it stands', () => {
  const asked = askRestart(null, ['alpha', 'beta'], NOW).held
  const saved = markRestart({ project: 'alpha', saved: `  Phase 2 pushed.\n${'x'.repeat(400)}` }, asked, REPOS, NOW + 1)
  if ('error' in saved) throw new Error(saved.error)
  const stopped = markRestart({ project: 'beta', stopped: 'Ended with an error; work is on disk.' }, saved.held, REPOS, NOW + 2)
  if ('error' in stopped) throw new Error(stopped.error)

  expect(saved.held.projects.alpha?.state).toBe('saved')
  expect(saved.held.projects.alpha?.text?.length).toBe(300)
  expect(saved.held.projects.alpha?.text?.startsWith('Phase 2 pushed. x')).toBe(true)
  expect(saved.answer).toBe('Recorded: alpha has saved. 1 of 2 still to answer.')
  expect(stopped.answer).toBe(
    'Recorded: beta has stopped. All have answered. Now hand in the app\'s sessions with the sessions tool: the page reads safe only with a session list handed in after the last answer, at most 5 minutes old, that shows none of them working.',
  )
  // A project that started working after the request can be added.
  const late = markRestart({ project: 'gamma', saved: 'Idle.' }, stopped.held, REPOS, NOW + 3)
  expect('held' in late && Object.keys(late.held.projects)).toEqual(['alpha', 'beta', 'gamma'])
})

test('a mark is refused without an open request, a known project, or a line of text', () => {
  const asked = askRestart(null, ['alpha'], NOW).held

  expect(markRestart({ project: 'alpha', saved: 'ok' }, null, REPOS, NOW)).toEqual({
    error: 'No restart was asked for on the dashboard.',
  })
  expect('error' in markRestart({ project: 'zeta', saved: 'ok' }, asked, REPOS, NOW)).toBe(true)
  expect('error' in markRestart({ project: 'alpha' }, asked, REPOS, NOW)).toBe(true)
  expect('error' in markRestart({ project: 'alpha', saved: '  ' }, asked, REPOS, NOW)).toBe(true)
  expect('error' in markRestart({ project: 'alpha', saved: 'a', stopped: 'b' }, asked, REPOS, NOW)).toBe(true)
  expect('error' in markRestart({ project: 'alpha', saved: 7 }, asked, REPOS, NOW)).toBe(true)
})

test('the band says who still has to answer, and reads safe only when all have', () => {
  const asked = { ...askRestart(null, ['alpha', 'beta'], NOW).held, toldAt: NOW }
  const one = markRestart({ project: 'beta', saved: 'Pushed.' }, asked, REPOS, NOW)
  if ('error' in one) throw new Error(one.error)
  const all = markRestart({ project: 'alpha', stopped: 'Not running.' }, one.held, REPOS, NOW)
  if ('error' in all) throw new Error(all.error)
  const fresh = facts({ now: NOW + 2, sessions: listAt(NOW + 1) })

  expect(restartBand(null, fresh)).toBeNull()
  expect(restartBand(one.held, fresh)).toEqual({
    title: 'Restart asked: 1 of 2 sessions have saved. Do not restart yet.',
    isSafe: false,
    lines: [
      { project: 'alpha', state: 'asked', text: 'has not answered yet' },
      { project: 'beta', state: 'saved', text: 'Pushed.' },
    ],
  })
  expect(restartBand(all.held, fresh)).toMatchObject({ title: 'Safe to restart now', isSafe: true })
  expect(restartBand(all.held, fresh)?.lines[0]).toEqual({ project: 'alpha', state: 'stopped', text: 'Not running.' })
})
