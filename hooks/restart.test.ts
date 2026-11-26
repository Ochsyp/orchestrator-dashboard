import { expect, test } from 'claude-code/testing'

import { askRestart, markRestart, restartBand, restoreRestart } from './restart'

const REPOS = ['alpha', 'beta', 'gamma']
const NOW = Date.parse('2026-11-13T12:00:00Z')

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
  expect(restartBand(asked)).toEqual({
    title: 'Restart asked: the orchestrator has not taken the request yet. Do not restart yet.',
    isSafe: false,
    lines: [],
  })
  expect(restartBand({ ...asked, toldAt: NOW + 5 })).toEqual({ title: 'Safe to restart now', isSafe: true, lines: [] })
})

test('a project that starts working after the request keeps the page from reading safe', () => {
  const asked = { ...askRestart(null, ['alpha'], NOW).held, toldAt: NOW }
  const saved = markRestart({ project: 'alpha', saved: 'Pushed.' }, asked, REPOS, NOW)
  if ('error' in saved) throw new Error(saved.error)

  expect(restartBand(saved.held, ['alpha'])).toMatchObject({ isSafe: true })
  expect(restartBand(saved.held, ['alpha', 'beta'])).toEqual({
    title: 'Restart asked: 1 of 2 sessions have saved. Do not restart yet.',
    isSafe: false,
    lines: [
      { project: 'alpha', state: 'saved', text: 'Pushed.' },
      { project: 'beta', state: 'asked', text: 'started working after the request' },
    ],
  })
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
  expect(stopped.answer).toBe('Recorded: beta has stopped. All have answered: the page says it is safe to restart.')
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

  expect(restartBand(null)).toBeNull()
  expect(restartBand(one.held)).toEqual({
    title: 'Restart asked: 1 of 2 sessions have saved. Do not restart yet.',
    isSafe: false,
    lines: [
      { project: 'alpha', state: 'asked', text: 'has not answered yet' },
      { project: 'beta', state: 'saved', text: 'Pushed.' },
    ],
  })
  expect(restartBand(all.held)).toMatchObject({ title: 'Safe to restart now', isSafe: true })
  expect(restartBand(all.held)?.lines[0]).toEqual({ project: 'alpha', state: 'stopped', text: 'Not running.' })
})
