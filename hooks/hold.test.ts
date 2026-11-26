import { expect, test } from 'claude-code/testing'

import { NO_HOLDS, holdAll, holdProject, keepHolds, restartedLine, restoreHolds } from './hold'

const NOW = Date.parse('2026-11-14T12:00:00Z')

test('a working project put on hold is noted with its time, and the session is told to have it save', () => {
  const done = holdProject(NO_HOLDS, 'alpha', 'hold', true, NOW)

  expect(done.holds).toEqual({ all: null, projects: { alpha: { at: NOW, wasWorking: true } } })
  expect(done.lines).toEqual([
    'Dashboard: the user put alpha on hold on the dashboard page.',
    'Its session is working. Have it save as for a restart (commit and push what is whole, never on main; write down where it is; stop its background work), then report the project as idle. Start or resume nothing for it until the user takes the hold off.',
  ])
})

test('a project that was not working is put on hold without a word to the session', () => {
  const done = holdProject(NO_HOLDS, 'alpha', 'hold', false, NOW)

  expect(done.holds.projects).toEqual({ alpha: { at: NOW, wasWorking: false } })
  expect(done.lines).toBe(null)
})

test('taking the hold off tells the session only when the hold had stopped a working project', () => {
  const worked = holdProject(NO_HOLDS, 'alpha', 'hold', true, NOW).holds
  const idle = holdProject(NO_HOLDS, 'alpha', 'hold', false, NOW).holds

  expect(holdProject(worked, 'alpha', 'auto', false, NOW + 5000)).toEqual({
    holds: NO_HOLDS,
    lines: [
      'Dashboard: the user took the hold off alpha.',
      'Its session was stopped for the hold. It may go on when the queue gives it a slot.',
    ],
  })
  expect(holdProject(idle, 'alpha', 'first', false, NOW + 5000)).toEqual({ holds: NO_HOLDS, lines: null })
})

test('a hold that is clicked again keeps its first time, and another priority changes nothing', () => {
  const held = holdProject(NO_HOLDS, 'alpha', 'hold', true, NOW).holds

  expect(holdProject(held, 'alpha', 'hold', true, NOW + 5000)).toEqual({ holds: held, lines: null })
  expect(holdProject(held, 'beta', 'first', true, NOW + 5000)).toEqual({ holds: held, lines: null })
})

test('Hold all names who works now and says that nothing may start, also after a restart', () => {
  const done = holdAll(NO_HOLDS, true, ['alpha', 'beta'], [], NOW)

  expect(done?.holds).toEqual({ all: NOW, projects: {} })
  expect(done?.lines).toEqual([
    'Dashboard: the user holds ALL sessions ("Hold all" on the dashboard page).',
    'Working now: alpha, beta.',
    'Have each working session save as for a restart (commit and push what is whole, never on main; write down where it is; stop its background work), then report each project as idle. Start or resume no session, also not after a restart of the app, until the user lets sessions run.',
  ])
  expect(holdAll(NO_HOLDS, true, [], [], NOW)?.lines[1]).toBe('Working now: none.')
})

test('letting sessions run again says so once, and names what is still on hold', () => {
  const all = holdAll(NO_HOLDS, true, [], [], NOW)?.holds ?? NO_HOLDS

  expect(holdAll(all, false, [], ['delta'], NOW + 5000)).toEqual({
    holds: NO_HOLDS,
    lines: [
      'Dashboard: the user lets sessions run again ("Let sessions run" on the dashboard page).',
      'Resume by the queue. Still on hold, start or resume nothing for: delta.',
    ],
  })
  expect(holdAll(all, false, [], [], NOW + 5000)?.lines[1]).toBe('Resume by the queue.')
  // Asked for what already holds: nothing changes and nobody is told.
  expect(holdAll(all, true, ['alpha'], [], NOW + 5000)).toBe(null)
  expect(holdAll(NO_HOLDS, false, [], [], NOW)).toBe(null)
})

test('while all are held, a single hold or release is not told again', () => {
  const all = holdAll(NO_HOLDS, true, ['alpha'], [], NOW)?.holds ?? NO_HOLDS
  const held = holdProject(all, 'alpha', 'hold', true, NOW + 1000)

  expect(held.lines).toBe(null)
  expect(holdProject(held.holds, 'alpha', 'auto', false, NOW + 2000).lines).toBe(null)
})

test('a hold set while all were held is told when it comes off later: Hold all had stopped that session', () => {
  const all = holdAll(NO_HOLDS, true, ['alpha'], [], NOW)?.holds ?? NO_HOLDS
  // By now alpha has saved and reads idle.
  const held = holdProject(all, 'alpha', 'hold', false, NOW + 1000).holds
  const running = holdAll(held, false, [], ['alpha'], NOW + 2000)?.holds ?? NO_HOLDS

  expect(holdProject(running, 'alpha', 'auto', false, NOW + 3000).lines?.[0]).toBe(
    'Dashboard: the user took the hold off alpha.',
  )
})

test('a project that left the plan loses its hold', () => {
  const held = holdProject(holdProject(NO_HOLDS, 'alpha', 'hold', true, NOW).holds, 'beta', 'hold', false, NOW).holds

  expect(keepHolds(held, ['beta'])).toEqual({ all: null, projects: { beta: { at: NOW, wasWorking: false } } })
  // Nothing to drop: the same value, so the caller can tell that nothing changed.
  expect(keepHolds(held, ['alpha', 'beta'])).toBe(held)
})

test('after a restart the session is told whom not to resume', () => {
  const all = { all: NOW, projects: {} }

  expect(restartedLine(NO_HOLDS, [])).toBe('Resume the sessions by the queue, then call the restart tool with done.')
  expect(restartedLine(NO_HOLDS, ['delta', 'beta'])).toBe(
    'Resume the sessions by the queue, but none for a project on hold (delta, beta), then call the restart tool with done.',
  )
  expect(restartedLine(all, ['delta'])).toBe(
    'The user holds ALL sessions: resume none. Call the restart tool with done.',
  )
})

test('what the store holds is checked: only projects that are on hold keep their time', () => {
  const stored = {
    all: NOW,
    projects: {
      alpha: { at: NOW, wasWorking: true },
      beta: { at: NOW, wasWorking: false },
      gamma: { at: 'yesterday', wasWorking: true },
      delta: 'on',
    },
  }
  const priorities = { alpha: 'hold', gamma: 'hold', delta: 'hold', beta: 'first' } as const

  expect(restoreHolds(stored, priorities)).toEqual({
    all: NOW,
    projects: { alpha: { at: NOW, wasWorking: true } },
  })
  expect(restoreHolds(null, priorities)).toEqual(NO_HOLDS)
  expect(restoreHolds({ all: 'yes', projects: [] }, priorities)).toEqual(NO_HOLDS)
})
