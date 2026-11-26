import { expect, test } from 'claude-code/testing'

import { restoreSessions, sessionsOf, straySessions, takeSessions } from './sessions'

const NOW = Date.parse('2026-11-20T12:00:00Z')
const REPOS = ['alpha', 'beta']

const one = (part: Record<string, unknown> = {}) => ({
  project: 'alpha',
  title: 'alpha: phase 2',
  state: 'idle',
  lastActivityAt: '2026-11-20T11:48:00.000Z',
  ...part,
})

test('a handed-in list is kept with its time, and the answer counts it', () => {
  const taken = takeSessions(
    {
      sessions: [
        one(),
        one({ project: 'beta', title: 'beta: release', state: 'running' }),
        one({ project: undefined, title: 'Side chat', state: 'archived', lastActivityAt: undefined }),
      ],
    },
    REPOS,
    NOW,
  )

  expect(taken).toEqual({
    held: {
      at: NOW,
      sessions: [
        { project: 'alpha', title: 'alpha: phase 2', state: 'idle', lastActivityAt: NOW - 12 * 60_000 },
        { project: 'beta', title: 'beta: release', state: 'running', lastActivityAt: NOW - 12 * 60_000 },
        { project: null, title: 'Side chat', state: 'archived', lastActivityAt: null },
      ],
    },
    answer: 'Recorded: 3 sessions (1 running, 1 idle, 1 archived); 1 belongs to no project.',
  })
})

test('an empty list is a report too: the app shows no session', () => {
  expect(takeSessions({ sessions: [] }, REPOS, NOW)).toEqual({
    held: { at: NOW, sessions: [] },
    answer: 'Recorded: 0 sessions.',
  })
})

test('the time of the last activity may be a number, and a title is tidied to one short line', () => {
  const taken = takeSessions(
    { sessions: [one({ lastActivityAt: NOW - 5_000, title: `  alpha:\n\tphase 2  ${'x'.repeat(200)}` })] },
    REPOS,
    NOW,
  )

  expect('held' in taken && taken.held.sessions[0]?.lastActivityAt).toBe(NOW - 5_000)
  expect('held' in taken && taken.held.sessions[0]?.title.startsWith('alpha: phase 2 xxx')).toBe(true)
  expect('held' in taken && taken.held.sessions[0]?.title.length).toBe(120)
})

test('characters that draw nothing are taken out of a title', () => {
  // A right-to-left override could turn "title: idle" around on the page.
  // The characters are made from their numbers, so none stands in this file.
  const mark = (code: number) => String.fromCodePoint(code)
  const title = `alpha${mark(0x202e)}: phase${mark(0)} 2${mark(0x200b)} ${mark(0x2066)}x${mark(0x2069)}${mark(0x2028)}y${mark(0xfeff)}`
  const taken = takeSessions({ sessions: [one({ title })] }, REPOS, NOW)

  expect('held' in taken && taken.held.sessions[0]?.title).toBe('alpha : phase 2 x y')
  // A title of nothing else is no title.
  expect(takeSessions({ sessions: [one({ title: mark(0x202e) + mark(0x200b) })] }, REPOS, NOW)).toEqual({
    error: 'Session 1 needs a title.',
  })
})

test('a list that cannot be right is refused whole, with the reason', () => {
  const refuse = (input: unknown) => {
    const taken = takeSessions(input as Record<string, unknown>, REPOS, NOW)

    return 'error' in taken ? taken.error : 'taken'
  }
  const missing = 'Give sessions: the list of sessions as the app shows them, also when it is empty.'

  expect(refuse({})).toBe(missing)
  expect(refuse({ sessions: 'all' })).toBe(missing)
  expect(refuse({ sessions: Array.from({ length: 41 }, () => one()) })).toBe(
    'At most 40 sessions fit; 41 were given. Leave out archived ones that belong to no project.',
  )
  expect(refuse({ sessions: [one(), 'alpha'] })).toBe('Session 2 is not an object with title and state.')
  expect(refuse({ sessions: [one({ title: '  ' })] })).toBe('Session 1 needs a title.')
  expect(refuse({ sessions: [one({ title: 7 })] })).toBe('Session 1 needs a title.')
  expect(refuse({ sessions: [one({ state: 'busy' })] })).toBe(
    'Session 1 ("alpha: phase 2") needs a state: running, idle or archived.',
  )
  expect(refuse({ sessions: [one({ project: 'gamma' })] })).toBe(
    'Session 1 ("alpha: phase 2") names the unknown project "gamma". Known projects: alpha, beta. Leave project out for a session that belongs to none.',
  )
  expect(refuse({ sessions: [one({ project: 7 })] })).toBe(
    'Session 1 ("alpha: phase 2") names the unknown project "7". Known projects: alpha, beta. Leave project out for a session that belongs to none.',
  )
  const time = 'Session 1 ("alpha: phase 2") has a lastActivityAt that is no time. Give it as the app does, such as 2026-11-20T10:03:16.868Z, or leave it out.'
  expect(refuse({ sessions: [one({ lastActivityAt: 'yesterday' })] })).toBe(time)
  expect(refuse({ sessions: [one({ lastActivityAt: true })] })).toBe(time)
  expect(refuse({ sessions: [one({ lastActivityAt: Number.NaN })] })).toBe(time)
  // A time well ahead of the clock is a mistake, not an activity.
  expect(refuse({ sessions: [one({ lastActivityAt: NOW + 10 * 60_000 })] })).toBe(time)
  expect(refuse({ sessions: [one({ lastActivityAt: NOW + 60_000 })] })).toBe('taken')
  // So is one from over ten years back: seconds given for milliseconds, 0,
  // a negative number, or text that only happens to parse as a year.
  expect(refuse({ sessions: [one({ lastActivityAt: Math.floor(NOW / 1000) })] })).toBe(time)
  expect(refuse({ sessions: [one({ lastActivityAt: 0 })] })).toBe(time)
  expect(refuse({ sessions: [one({ lastActivityAt: -5 })] })).toBe(time)
  expect(refuse({ sessions: [one({ lastActivityAt: '1' })] })).toBe(time)
})

test('a stored report is taken back only when it is whole, and is marked as from before the start', () => {
  const held = { at: NOW, sessions: [{ project: null, title: 'Side chat', state: 'idle', lastActivityAt: null }] }

  expect(restoreSessions(held)).toEqual({ ...held, wasRestored: true })
  expect(restoreSessions(undefined)).toBeNull()
  expect(restoreSessions({ at: 'now', sessions: [] })).toBeNull()
  expect(restoreSessions({ at: NOW, sessions: [{ title: 'x', state: 'busy', project: null, lastActivityAt: null }] })).toBeNull()
  expect(restoreSessions({ at: NOW, sessions: [{ title: 'x', state: 'idle', project: 7, lastActivityAt: null }] })).toBeNull()
  expect(restoreSessions({ at: NOW, sessions: [{ title: 'x', state: 'idle', project: null, lastActivityAt: 'then' }] })).toBeNull()
})

test("a project's sessions come running first, then by their last activity", () => {
  const report = {
    at: NOW,
    sessions: [
      { project: 'alpha', title: 'older', state: 'idle' as const, lastActivityAt: NOW - 90_000 },
      { project: 'alpha', title: 'archived', state: 'archived' as const, lastActivityAt: NOW - 1_000 },
      { project: 'alpha', title: 'no time', state: 'idle' as const, lastActivityAt: null },
      { project: 'alpha', title: 'newer', state: 'idle' as const, lastActivityAt: NOW - 30_000 },
      { project: 'alpha', title: 'running', state: 'running' as const, lastActivityAt: NOW - 600_000 },
      { project: 'beta', title: 'other project', state: 'running' as const, lastActivityAt: NOW },
    ],
  }

  expect(sessionsOf(report, 'alpha').map(session => session.title)).toEqual([
    'running',
    'newer',
    'older',
    'no time',
    'archived',
  ])
  expect(sessionsOf(report, 'gamma')).toEqual([])
})

test('a session of no project, or of one that left the plan, counts as belonging to none', () => {
  const report = {
    at: NOW,
    sessions: [
      { project: 'alpha', title: 'alpha: phase 2', state: 'idle' as const, lastActivityAt: null },
      { project: null, title: 'Side chat', state: 'idle' as const, lastActivityAt: NOW - 60_000 },
      { project: 'gone', title: 'gone: cleanup', state: 'running' as const, lastActivityAt: null },
    ],
  }

  expect(straySessions(report, REPOS).map(session => session.title)).toEqual(['gone: cleanup', 'Side chat'])
})
