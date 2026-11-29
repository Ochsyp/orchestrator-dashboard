import { expect, test } from 'claude-code/testing'

import { applyReport, keepOpenWaits, restoreWaits, statusText } from './report'
import type { Held, Shown } from './report'

const NOW = 1_000_000
const REPOS = ['alpha', 'beta']
const EMPTY: Held = { overrides: {}, notes: [], activity: {} }

test('a project with a state and a text sets that project status, stamped now', () => {
  const done = applyReport({ project: 'alpha', state: 'working', text: 'phase 2' }, EMPTY, REPOS, NOW)

  expect(done).toEqual({
    held: {
      overrides: { alpha: { state: 'working', text: 'phase 2', at: NOW } },
      notes: [],
      activity: {},
    },
    answer: 'Recorded: alpha is working (phase 2).',
  })
})

test('a finished step is added to that project, newest last, with a status in the same call', () => {
  const first = applyReport({ project: 'alpha', done: ' Restore test passes ' }, EMPTY, REPOS, NOW)
  if ('error' in first) throw new Error(first.error)
  const second = applyReport(
    { project: 'alpha', state: 'working', text: 'verify step', done: 'Wrote the verify step' },
    first.held,
    REPOS,
    NOW + 60,
  )
  if ('error' in second) throw new Error(second.error)

  expect(first.answer).toBe('Recorded: alpha step noted.')
  expect(second.held.activity).toEqual({
    alpha: [
      { text: 'Restore test passes', at: NOW },
      { text: 'Wrote the verify step', at: NOW + 60 },
    ],
  })
  expect(second.held.overrides.alpha?.text).toBe('verify step')
  expect(second.answer).toBe('Recorded: alpha is working (verify step). alpha step noted.')
})

test('a project keeps its newest 20 steps, each cut to 160 characters', () => {
  let held = EMPTY
  for (let index = 0; index < 21; index += 1) {
    const done = applyReport({ project: 'alpha', done: `step ${index}` }, held, REPOS, NOW + index)
    if ('error' in done) throw new Error(done.error)
    held = done.held
  }
  const long = applyReport({ project: 'beta', done: 'x'.repeat(300) }, held, REPOS, NOW)

  expect(held.activity.alpha?.length).toBe(20)
  expect(held.activity.alpha?.[0]?.text).toBe('step 1')
  expect('held' in long && long.held.activity.beta?.[0]?.text.length).toBe(160)
})

test('a finished step needs a project', () => {
  expect('error' in applyReport({ done: 'Did something' }, EMPTY, REPOS, NOW)).toBe(true)
  expect('error' in applyReport({ project: 'gamma', done: 'x' }, EMPTY, REPOS, NOW)).toBe(true)
})

test('a status text is cut to 80 characters', () => {
  const done = applyReport(
    { project: 'alpha', state: 'idle', text: 'x'.repeat(200) },
    EMPTY,
    REPOS,
    NOW,
  )

  expect('held' in done && done.held.overrides.alpha?.text.length).toBe(80)
})

test('an unknown project is refused and names the known ones', () => {
  expect(applyReport({ project: 'gamma', state: 'idle', text: 't' }, EMPTY, REPOS, NOW)).toEqual({
    error: 'Unknown project "gamma". Known projects: alpha, beta.',
  })
})

test('a project without both a state and a text is refused', () => {
  const noText = applyReport({ project: 'alpha', state: 'idle' }, EMPTY, REPOS, NOW)
  const badState = applyReport({ project: 'alpha', state: 'busy', text: 't' }, EMPTY, REPOS, NOW)

  expect('error' in noText).toBe(true)
  expect('error' in badState).toBe(true)
})

test('a project can be reported as blocked, with what it waits for as its text', () => {
  const done = applyReport(
    { project: 'alpha', state: 'blocked', text: 'waits for standard 1.2.0' },
    EMPTY,
    REPOS,
    NOW,
  )

  expect(done).toEqual({
    held: {
      overrides: { alpha: { state: 'blocked', text: 'waits for standard 1.2.0', at: NOW } },
      notes: [],
      activity: {},
    },
    answer: 'Recorded: alpha is blocked (waits for standard 1.2.0).',
  })
  // Like any state it needs its text, and the refusal names it among the others.
  expect(applyReport({ project: 'alpha', state: 'blocked' }, EMPTY, REPOS, NOW)).toEqual({
    error:
      'A project needs a state (working, you, idle, blocked or error) with a text, a finished step (done), or clear.',
  })
  // A blocked project has no session that waits for its own run.
  expect('error' in applyReport({ project: 'alpha', state: 'blocked', text: 't', waiting: true }, EMPTY, REPOS, NOW)).toBe(true)
})

test('a finished step ends a reported wait, since the work went on; other states stay', () => {
  const held = (state: 'blocked' | 'working') => ({
    ...EMPTY,
    overrides: { alpha: { state, text: 'waits for standard 1.2.0', at: NOW - 60 } },
  })
  const stepped = applyReport({ project: 'alpha', done: 'Merged phase 3' }, held('blocked'), REPOS, NOW)
  if ('error' in stepped) throw new Error(stepped.error)

  // The wait is gone, so the row follows GitHub again; the step is noted.
  expect(stepped.held.overrides).toEqual({})
  expect(stepped.held.activity).toEqual({ alpha: [{ text: 'Merged phase 3', at: NOW }] })
  // A step with a new status in the same call keeps that status.
  const restated = applyReport(
    { project: 'alpha', state: 'blocked', text: 'waits for the next release', done: 'Merged phase 3' },
    held('blocked'),
    REPOS,
    NOW,
  )
  if ('error' in restated) throw new Error(restated.error)
  expect(restated.held.overrides).toEqual({ alpha: { state: 'blocked', text: 'waits for the next release', at: NOW } })
  // A step while working leaves the working status as it was.
  const working = applyReport({ project: 'alpha', done: 'Wrote the tests' }, held('working'), REPOS, NOW)
  if ('error' in working) throw new Error(working.error)
  expect(working.held.overrides).toEqual(held('working').overrides)
})

test('a project with clear drops its reported status, so the row follows GitHub again', () => {
  const held: Held = {
    overrides: {
      alpha: { state: 'working', text: 't', at: 1 },
      beta: { state: 'idle', text: 'u', at: 2 },
    },
    notes: [],
    activity: {},
  }

  expect(applyReport({ project: 'alpha', clear: true }, held, REPOS, NOW)).toEqual({
    held: { overrides: { beta: { state: 'idle', text: 'u', at: 2 } }, notes: [], activity: {} },
    answer: 'Recorded: alpha status cleared.',
  })
  expect('error' in applyReport({ project: 'gamma', clear: true }, held, REPOS, NOW)).toBe(true)
})

test('a note is appended and only the newest 20 are kept', () => {
  const full: Held = {
    overrides: {},
    notes: Array.from({ length: 20 }, (_, index) => ({ text: `n${index}`, at: index })),
    activity: {},
  }
  const done = applyReport({ note: 'newest' }, full, REPOS, NOW)

  expect('held' in done && done.held.notes.length).toBe(20)
  expect('held' in done && done.held.notes.at(-1)).toEqual({ text: 'newest', at: NOW })
  expect('held' in done && done.held.notes[0]?.text).toBe('n1')
})

test('clearNotes empties the notes and leaves the statuses alone', () => {
  const held: Held = {
    overrides: { alpha: { state: 'idle', text: 't', at: 1 } },
    notes: [{ text: 'old', at: 1 }],
    activity: {},
  }
  const done = applyReport({ clearNotes: true }, held, REPOS, NOW)

  expect(done).toEqual({
    held: { overrides: held.overrides, notes: [], activity: {} },
    answer: 'Recorded: notes cleared.',
  })
})

test('a call that says nothing is refused', () => {
  expect('error' in applyReport({}, EMPTY, REPOS, NOW)).toBe(true)
  expect('error' in applyReport({ note: '   ' }, EMPTY, REPOS, NOW)).toBe(true)
})

test('the status command prints one line per project, like the old report', () => {
  expect(
    statusText([
      { repo: 'alpha', merged: 1, total: 4, status: { state: 'you', text: 'review #1, CI green' } },
      { repo: 'beta', merged: 7, total: 7, status: { state: 'idle', text: 'plan complete' } },
    ]),
  ).toBe(
    'alpha: 1/4 merged; you: review #1, CI green\nbeta: 7/7 merged; idle: plan complete',
  )
})

const SHOWN = { alpha: { number: 7, headOid: 'abc1234def' } }

test('a review and a privacy result are stored for the shown pull request at its commit', () => {
  const done = applyReport(
    { project: 'alpha', pr: 7, commit: 'abc1234', review: 'clean', privacy: 'clean' },
    EMPTY,
    REPOS,
    NOW,
    SHOWN,
  )
  if ('error' in done) throw new Error(done.error)

  // Kept per pull request, so two open ones of a project do not share a result.
  expect(done.held.ready).toEqual({
    'alpha#7': { pr: 7, headOid: 'abc1234def', review: 'clean', privacy: 'clean', at: NOW },
  })
  expect(done.answer).toBe('Recorded: alpha #7 at abc1234: review clean, privacy clean.')
  // No status was given, so none is stored.
  expect(done.held.overrides).toEqual({})
})

test('a result is taken for any open pull request of the project, each at its own commit', () => {
  const open = { alpha: [{ number: 9, headOid: 'fff9999aaa' }, { number: 7, headOid: 'abc1234def' }] }
  const first = applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', review: 'clean', privacy: 'clean' }, EMPTY, REPOS, NOW, open)
  if ('error' in first) throw new Error(first.error)
  const second = applyReport({ project: 'alpha', pr: 9, commit: 'fff9999', review: 'blocking', findings: ['Fix it.'] }, first.held, REPOS, NOW + 5, open)
  if ('error' in second) throw new Error(second.error)

  expect(second.answer).toBe('Recorded: alpha #9 at fff9999: review blocking (1 finding), privacy not reported.')
  expect(second.held.ready).toEqual({
    'alpha#7': { pr: 7, headOid: 'abc1234def', review: 'clean', privacy: 'clean', at: NOW },
    'alpha#9': { pr: 9, headOid: 'fff9999aaa', review: 'blocking', privacy: null, at: NOW + 5, findings: ['Fix it.'] },
  })
  // Each is held to its own commit, and one that is not open is named as such.
  expect('error' in applyReport({ project: 'alpha', pr: 9, commit: 'abc1234', review: 'clean' }, EMPTY, REPOS, NOW, open)).toBe(true)
  expect(applyReport({ project: 'alpha', pr: 8, commit: 'abc1234', review: 'clean' }, EMPTY, REPOS, NOW, open)).toEqual({
    error: 'alpha #8 is not an open pull request on the dashboard (open: #9, #7).',
  })
  expect(applyReport({ project: 'alpha', pr: 8, commit: 'abc1234', review: 'clean' }, EMPTY, REPOS, NOW, { alpha: [] })).toEqual({
    error: 'alpha has no open pull request on the dashboard.',
  })
})

test('a result stored before pull requests had their own entries is still built on', () => {
  // Privacy was reported under the project's name; the review comes now.
  const before = { ...EMPTY, ready: { alpha: { pr: 7, headOid: 'abc1234def', review: null, privacy: 'clean' as const, at: NOW } } }
  const done = applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', review: 'clean' }, before, REPOS, NOW + 5, SHOWN)
  if ('error' in done) throw new Error(done.error)

  expect(done.held.ready?.['alpha#7']).toEqual({ pr: 7, headOid: 'abc1234def', review: 'clean', privacy: 'clean', at: NOW + 5 })
  // The old entry is gone: one pull request, one entry.
  expect(done.held.ready?.alpha).toBe(undefined)
})

test('a finished step can come with a longer account, which is handed on for the history and not kept on the card', () => {
  const done = applyReport(
    { project: 'alpha', done: 'Wrote the size guard', detail: 'Added `guard.py`.\n\n- 12 tests pass' },
    EMPTY,
    REPOS,
    NOW,
  )
  if ('error' in done) throw new Error(done.error)

  expect(done.detail).toBe('Added `guard.py`.\n\n- 12 tests pass')
  expect(done.held.activity.alpha).toEqual([{ text: 'Wrote the size guard', at: NOW }])
  expect(done.answer).toBe('Recorded: alpha step noted, with its account.')
  // Without one there is none; an account alone, or one that is no text, is refused.
  const bare = applyReport({ project: 'alpha', done: 'x' }, EMPTY, REPOS, NOW)
  expect('held' in bare && bare.detail).toBe(undefined)
  expect(applyReport({ project: 'alpha', state: 'idle', text: 'x', detail: 'y' }, EMPTY, REPOS, NOW)).toEqual({
    error: 'A detail belongs to a finished step: give done in the same call.',
  })
  expect('error' in applyReport({ project: 'alpha', done: 'x', detail: 7 }, EMPTY, REPOS, NOW)).toBe(true)
  // An empty one is no account.
  const empty = applyReport({ project: 'alpha', done: 'x', detail: '  \n ' }, EMPTY, REPOS, NOW)
  expect('held' in empty && empty.detail).toBe(undefined)
  expect('held' in empty && empty.answer).toBe('Recorded: alpha step noted.')
})

test('a report keeps the results of other open pull requests and drops those of closed ones', () => {
  const entry = (pr: number) => ({ pr, headOid: `head${pr}`, review: 'clean' as const, privacy: 'clean' as const, at: NOW })
  const before = {
    ...EMPTY,
    ready: {
      // Old style, for another pull request that is still open: it stays.
      alpha: entry(9),
      // For one that was merged or closed since: it goes.
      'alpha#5': entry(5),
      // Another project's: never touched.
      'beta#3': entry(3),
    },
  }
  const open = { alpha: [{ number: 9, headOid: 'head9' }, { number: 7, headOid: 'abc1234def' }] }
  const done = applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', privacy: 'clean' }, before, REPOS, NOW + 5, open)
  if ('error' in done) throw new Error(done.error)

  expect(Object.keys(done.held.ready ?? {}).sort()).toEqual(['alpha', 'alpha#7', 'beta#3'])
  expect(done.held.ready?.alpha).toEqual(entry(9))
})

test('review and privacy can be reported one after the other for the same commit', () => {
  const first = applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', review: 'blocking' }, EMPTY, REPOS, NOW, SHOWN)
  if ('error' in first) throw new Error(first.error)
  const second = applyReport(
    { project: 'alpha', pr: 7, commit: 'abc1234def', privacy: 'clean' },
    first.held,
    REPOS,
    NOW + 5,
    SHOWN,
  )
  if ('error' in second) throw new Error(second.error)

  expect(first.answer).toBe('Recorded: alpha #7 at abc1234: review blocking, privacy not reported.')
  expect(second.held.ready?.['alpha#7']).toEqual({
    pr: 7,
    headOid: 'abc1234def',
    review: 'blocking',
    privacy: 'clean',
    at: NOW + 5,
  })
})

test('a result for a new commit starts over instead of keeping the old review', () => {
  const first = applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', review: 'clean', privacy: 'clean' }, EMPTY, REPOS, NOW, SHOWN)
  if ('error' in first) throw new Error(first.error)
  const pushed = { alpha: { number: 7, headOid: 'fff0000aaa' } }
  const second = applyReport(
    { project: 'alpha', pr: 7, commit: 'fff0000', privacy: 'clean' },
    first.held,
    REPOS,
    NOW + 5,
    pushed,
  )
  if ('error' in second) throw new Error(second.error)

  expect(second.held.ready?.['alpha#7']).toEqual({
    pr: 7,
    headOid: 'fff0000aaa',
    review: null,
    privacy: 'clean',
    at: NOW + 5,
  })
})

test('a result is refused without the shown pull request, its number, or a known value', () => {
  const refused = (input: Record<string, unknown>, shown: Record<string, { number: number; headOid: string }> = SHOWN) =>
    applyReport(input, EMPTY, REPOS, NOW, shown)

  expect(refused({ project: 'alpha', pr: 7, commit: 'abc1234', review: 'clean' }, {})).toEqual({
    error: 'alpha has no open pull request on the dashboard.',
  })
  expect(refused({ project: 'alpha', pr: 8, commit: 'abc1234', review: 'clean' })).toEqual({
    error: 'alpha #8 is not the pull request shown on the dashboard (#7).',
  })
  expect('error' in refused({ project: 'alpha', review: 'clean' })).toBe(true)
  expect('error' in refused({ project: 'alpha', pr: 7, commit: 'abc1234', review: 'fine' })).toBe(true)
  expect('error' in refused({ project: 'alpha', pr: 7, commit: 'abc1234', privacy: 'ok' })).toBe(true)
  expect('error' in refused({ pr: 7, commit: 'abc1234', review: 'clean' })).toBe(true)
})

test('a result must name the commit it was made for, and that must be the commit the card shows', () => {
  const refused = (commit: unknown, shown = SHOWN) =>
    applyReport({ project: 'alpha', pr: 7, commit, review: 'clean', privacy: 'clean' }, EMPTY, REPOS, NOW, shown)

  expect(refused(undefined)).toEqual({
    error: 'A review or privacy result needs the commit it was made for (commit): the full id or its first 7 characters or more.',
  })
  // Too short to tell commits apart.
  expect('error' in refused('abc12')).toBe(true)
  expect('error' in refused(7)).toBe(true)
  // The review was of an older commit; a push has landed since.
  expect(refused('abc1234', { alpha: { number: 7, headOid: 'fff0000aaa' } })).toEqual({
    error:
      'alpha #7 is at commit fff0000 on the dashboard, but the result is for abc1234. Nothing was recorded: a result only counts for the commit it was made for.',
  })
  expect('error' in refused('abc1234')).toBe(false)
  expect('error' in refused('abc1234def')).toBe(false)
  expect('error' in refused('ABC1234')).toBe(false)
})

test('a status and a result can come in one call', () => {
  const done = applyReport(
    { project: 'alpha', state: 'you', text: 'ready to merge #7', pr: 7, commit: 'abc1234', review: 'clean', privacy: 'clean' },
    EMPTY,
    REPOS,
    NOW,
    SHOWN,
  )
  if ('error' in done) throw new Error(done.error)

  expect(done.held.overrides.alpha?.state).toBe('you')
  expect(done.held.ready?.['alpha#7']?.review).toBe('clean')
})

test('a review result can bring its findings, a few plain lines', () => {
  const done = applyReport(
    {
      project: 'alpha',
      pr: 7,
      commit: 'abc1234',
      review: 'blocking',
      findings: ['  The size guard skips renamed files.  ', '', 'y'.repeat(400), 7],
    },
    EMPTY,
    REPOS,
    NOW,
    SHOWN,
  )
  if ('error' in done) throw new Error(done.error)

  // Empty lines and lines that are not text are left out; a line is cut at 240.
  expect(done.held.ready?.['alpha#7']?.findings).toEqual([
    'The size guard skips renamed files.',
    'y'.repeat(240),
  ])
  expect(done.answer).toBe(
    'Recorded: alpha #7 at abc1234: review blocking (2 findings), privacy not reported.',
  )
})

test('at most eight findings are kept, and one text counts as its lines', () => {
  const many = applyReport(
    { project: 'alpha', pr: 7, commit: 'abc1234', review: 'blocking', findings: Array.from({ length: 12 }, (_, index) => `finding ${index}`) },
    EMPTY,
    REPOS,
    NOW,
    SHOWN,
  )
  const text = applyReport(
    { project: 'alpha', pr: 7, commit: 'abc1234', review: 'clean', findings: 'One nit.\nAnother nit.' },
    EMPTY,
    REPOS,
    NOW,
    SHOWN,
  )
  if ('error' in many || 'error' in text) throw new Error('refused')

  expect(many.held.ready?.['alpha#7']?.findings?.length).toBe(8)
  expect(text.held.ready?.['alpha#7']?.findings).toEqual(['One nit.', 'Another nit.'])
})

test('a new review result replaces the old findings; a privacy result leaves them', () => {
  const first = applyReport(
    { project: 'alpha', pr: 7, commit: 'abc1234', review: 'blocking', findings: ['Fix the guard.'] },
    EMPTY,
    REPOS,
    NOW,
    SHOWN,
  )
  if ('error' in first) throw new Error(first.error)
  const privacy = applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', privacy: 'clean' }, first.held, REPOS, NOW + 1, SHOWN)
  if ('error' in privacy) throw new Error(privacy.error)
  const again = applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', review: 'clean' }, privacy.held, REPOS, NOW + 2, SHOWN)
  if ('error' in again) throw new Error(again.error)

  expect(privacy.held.ready?.['alpha#7']?.findings).toEqual(['Fix the guard.'])
  expect(again.held.ready?.['alpha#7']).toEqual({
    pr: 7,
    headOid: 'abc1234def',
    review: 'clean',
    privacy: 'clean',
    at: NOW + 2,
  })
})

test('a finding is one line: a line break inside a list entry is flattened', () => {
  const done = applyReport(
    { project: 'alpha', pr: 7, commit: 'abc1234', review: 'blocking', findings: ['First part\n  second part'] },
    EMPTY,
    REPOS,
    NOW,
    SHOWN,
  )
  if ('error' in done) throw new Error(done.error)

  expect(done.held.ready?.['alpha#7']?.findings).toEqual(['First part second part'])
})

test('findings are refused without a review result in the same call', () => {
  expect(applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', privacy: 'clean', findings: ['x'] }, EMPTY, REPOS, NOW, SHOWN)).toEqual({
    error: 'Findings belong to a review result: give review (clean or blocking) in the same call.',
  })
  expect('error' in applyReport({ project: 'alpha', state: 'idle', text: 't', findings: ['x'] }, EMPTY, REPOS, NOW, SHOWN)).toBe(true)
  expect('error' in applyReport({ project: 'alpha', pr: 7, commit: 'abc1234', review: 'clean', findings: 7 }, EMPTY, REPOS, NOW, SHOWN)).toBe(true)
})

test('a note is cut at 300 characters', () => {
  const done = applyReport({ note: 'x'.repeat(400) }, EMPTY, REPOS, NOW)
  if ('error' in done) throw new Error(done.error)

  expect(done.held.notes[0]?.text.length).toBe(300)
})

test('a working project can be reported as waiting for a long run of its own', () => {
  const said = applyReport(
    { project: 'alpha', state: 'working', text: 'runs its tests (about 25 min)', waiting: true },
    EMPTY,
    REPOS,
    NOW,
  )
  if ('error' in said) throw new Error(said.error)

  expect(said.held.overrides).toEqual({
    alpha: { state: 'working', text: 'runs its tests (about 25 min)', at: NOW, isWaiting: true },
  })
  expect(said.answer).toBe('Recorded: alpha is working, waiting for its own run (runs its tests (about 25 min)).')

  // The next status report without the word ends the waiting, as does waiting false.
  for (const next of [{}, { waiting: false }]) {
    const back = applyReport({ project: 'alpha', state: 'working', text: 'fixes a finding', ...next }, said.held, REPOS, NOW + 60)
    if ('error' in back) throw new Error(back.error)

    expect(back.held.overrides).toEqual({ alpha: { state: 'working', text: 'fixes a finding', at: NOW + 60 } })
    expect(back.answer).toBe('Recorded: alpha is working (fixes a finding).')
  }
})

test('waiting goes with working only, and is true or false', () => {
  const refused = {
    error: 'waiting is true or false and goes with state working: the session waits for a long run of its own.',
  }

  expect(applyReport({ project: 'alpha', state: 'idle', text: 'paused', waiting: true }, EMPTY, REPOS, NOW)).toEqual(refused)
  expect(applyReport({ project: 'alpha', state: 'you', text: 'merge #7', waiting: true }, EMPTY, REPOS, NOW)).toEqual(refused)
  expect(applyReport({ project: 'alpha', done: 'A step', waiting: true }, EMPTY, REPOS, NOW)).toEqual(refused)
  expect(applyReport({ project: 'alpha', state: 'working', text: 'x', waiting: 'yes' }, EMPTY, REPOS, NOW)).toEqual(refused)
  // false says nothing and is taken with any state.
  expect('error' in applyReport({ project: 'alpha', state: 'idle', text: 'paused', waiting: false }, EMPTY, REPOS, NOW)).toBe(false)
})

test('a finished step without a status keeps the waiting and leaves the status line as it is', () => {
  const waiting = applyReport(
    { project: 'alpha', state: 'working', text: 'runs its tests', waiting: true },
    EMPTY,
    REPOS,
    NOW,
  )
  if ('error' in waiting) throw new Error(waiting.error)

  const done = applyReport({ project: 'alpha', done: 'Tests passed' }, waiting.held, REPOS, NOW + 60)
  if ('error' in done) throw new Error(done.error)

  expect(done.held.overrides).toEqual({ alpha: { state: 'working', text: 'runs its tests', at: NOW, isWaiting: true } })
  // A step with a status in the same call is judged by that status alone.
  const both = applyReport(
    { project: 'alpha', state: 'working', text: 'still waits', waiting: true, done: 'Half done' },
    waiting.held,
    REPOS,
    NOW + 60,
  )
  if ('error' in both) throw new Error(both.error)
  expect(both.held.overrides.alpha).toEqual({ state: 'working', text: 'still waits', at: NOW + 60, isWaiting: true })
})

// --- what a pull request waits for -----------------------------------------

test('a pull request can be said to wait for something, without a state or a commit', () => {
  const done = applyReport({ project: 'alpha', pr: 7, waitsFor: '  the stick\n  check ' }, EMPTY, REPOS, NOW, SHOWN)
  if ('error' in done) throw new Error(done.error)

  expect(done.answer).toBe('Recorded: alpha #7 waits for: the stick check.')
  expect(done.held.waits).toEqual({ 'alpha#7': { pr: 7, reason: 'the stick check', at: NOW } })
  // Nothing else is touched.
  expect(done.held.overrides).toEqual({})
  expect(done.held.ready).toBe(undefined)
  // A reason is one line of 80 characters at most.
  const long = applyReport({ project: 'alpha', pr: 7, waitsFor: 'x'.repeat(120) }, EMPTY, REPOS, NOW, SHOWN)
  expect('held' in long && long.held.waits?.['alpha#7']?.reason.length).toBe(80)
})

test('waitOver lifts the wait, and says so when there was none', () => {
  const said = applyReport({ project: 'alpha', pr: 7, waitsFor: 'the stick check' }, EMPTY, REPOS, NOW, SHOWN)
  if ('error' in said) throw new Error(said.error)
  const over = applyReport({ project: 'alpha', pr: 7, waitOver: true }, said.held, REPOS, NOW + 5, SHOWN)
  if ('error' in over) throw new Error(over.error)
  const again = applyReport({ project: 'alpha', pr: 7, waitOver: true }, over.held, REPOS, NOW + 9, SHOWN)
  if ('error' in again) throw new Error(again.error)

  expect(over.answer).toBe('Recorded: alpha #7 no longer waits.')
  expect(over.held.waits).toEqual({})
  expect(again.answer).toBe('Recorded: alpha #7 was not waiting.')
})

test('a new reason replaces the old one, and the wait does not depend on the commit', () => {
  const first = applyReport({ project: 'alpha', pr: 7, waitsFor: 'the stick check' }, EMPTY, REPOS, NOW, SHOWN)
  if ('error' in first) throw new Error(first.error)
  // A push lands; the pull request still waits, and a later word replaces it.
  const pushed = { alpha: { number: 7, headOid: 'fff0000aaa' } }
  const second = applyReport({ project: 'alpha', pr: 7, waitsFor: "GitHub's real Docker checks" }, first.held, REPOS, NOW + 5, pushed)
  if ('error' in second) throw new Error(second.error)

  expect(second.held.waits).toEqual({ 'alpha#7': { pr: 7, reason: "GitHub's real Docker checks", at: NOW + 5 } })
})

test('a wait goes with a project and an open pull request, with the same words as a result', () => {
  const refused = (input: Record<string, unknown>, shown: Shown = SHOWN) => applyReport(input, EMPTY, REPOS, NOW, shown)

  expect(refused({ pr: 7, waitsFor: 'the stick check' })).toEqual({
    error: 'waitsFor and waitOver need the project and the pull request (pr) they belong to.',
  })
  expect(refused({ project: 'alpha', waitsFor: 'the stick check' })).toEqual({
    error: 'waitsFor and waitOver need the pull request number (pr).',
  })
  expect(refused({ project: 'alpha', pr: 7, waitsFor: 'the stick check' }, {})).toEqual({
    error: 'alpha has no open pull request on the dashboard.',
  })
  expect(refused({ project: 'alpha', pr: 8, waitOver: true })).toEqual({
    error: 'alpha #8 is not the pull request shown on the dashboard (#7).',
  })
  expect(refused({ project: 'alpha', pr: 8, waitsFor: 'x' }, { alpha: [{ number: 9, headOid: 'a' }, { number: 7, headOid: 'b' }] })).toEqual({
    error: 'alpha #8 is not an open pull request on the dashboard (open: #9, #7).',
  })
})

test('a reason must be a text with words in it, waitOver must be true, and the two do not go together', () => {
  const expected = {
    error: 'waitsFor is one line on what the pull request waits for, such as "the stick check".',
  }

  expect(applyReport({ project: 'alpha', pr: 7, waitsFor: '   ' }, EMPTY, REPOS, NOW, SHOWN)).toEqual(expected)
  expect(applyReport({ project: 'alpha', pr: 7, waitsFor: 7 }, EMPTY, REPOS, NOW, SHOWN)).toEqual(expected)
  expect(applyReport({ project: 'alpha', pr: 7, waitOver: false }, EMPTY, REPOS, NOW, SHOWN)).toEqual({
    error: 'waitOver is true, to lift what the pull request waits for.',
  })
  expect(applyReport({ project: 'alpha', pr: 7, waitsFor: 'x', waitOver: true }, EMPTY, REPOS, NOW, SHOWN)).toEqual({
    error: 'Give waitsFor or waitOver, not both.',
  })
})

test('a wait comes along with a status, a finished step and a result in one call', () => {
  const done = applyReport(
    {
      project: 'alpha',
      state: 'working',
      text: 'waits for the stick',
      done: 'Pushed the fix',
      pr: 7,
      commit: 'abc1234',
      review: 'clean',
      privacy: 'clean',
      waitsFor: 'the stick check',
    },
    EMPTY,
    REPOS,
    NOW,
    SHOWN,
  )
  if ('error' in done) throw new Error(done.error)

  expect(done.answer).toBe(
    'Recorded: alpha is working (waits for the stick). alpha step noted. alpha #7 at abc1234: review clean, privacy clean. alpha #7 waits for: the stick check.',
  )
  expect(done.held.waits?.['alpha#7']?.reason).toBe('the stick check')
  expect(done.held.ready?.['alpha#7']?.review).toBe('clean')
})

test('waits read back from the store keep only entries of the right shape', () => {
  expect(
    restoreWaits({
      'alpha#7': { pr: 7, reason: 'the stick check', at: 1 },
      'alpha#8': { pr: '8', reason: 'x', at: 1 },
      'alpha#9': { pr: 9, reason: '  ', at: 1 },
      'alpha#10': null,
      'beta#2': { pr: 2, reason: 'y' },
    }),
  ).toEqual({ 'alpha#7': { pr: 7, reason: 'the stick check', at: 1 } })
})

test('a refresh drops the waits of pull requests no longer open in a repo GitHub answered for, and keeps the rest', () => {
  const waits = {
    'alpha#7': { pr: 7, reason: 'still open', at: 1 },
    'alpha#5': { pr: 5, reason: 'closed since', at: 1 },
    'beta#3': { pr: 3, reason: 'GitHub did not answer', at: 1 },
  }
  const answered = (repo: string) => repo === 'alpha'
  const isOpen = (repo: string, pr: number) => repo === 'alpha' && pr === 7

  expect(keepOpenWaits(waits, answered, isOpen)).toEqual({
    'alpha#7': { pr: 7, reason: 'still open', at: 1 },
    'beta#3': { pr: 3, reason: 'GitHub did not answer', at: 1 },
  })
  // Nothing to drop: the very same record comes back, so nothing is written.
  const open = { 'alpha#7': { pr: 7, reason: 'still open', at: 1 } }
  expect(keepOpenWaits(open, answered, isOpen)).toBe(open)
})

test('writing a wait drops the waits of pull requests of the project that are no longer open', () => {
  const before: Held = {
    ...EMPTY,
    waits: {
      'alpha#5': { pr: 5, reason: 'merged since', at: 1 },
      'beta#3': { pr: 3, reason: 'another project', at: 1 },
    },
  }
  const done = applyReport({ project: 'alpha', pr: 7, waitsFor: 'the stick check' }, before, REPOS, NOW, SHOWN)
  if ('error' in done) throw new Error(done.error)

  expect(Object.keys(done.held.waits ?? {}).sort()).toEqual(['alpha#7', 'beta#3'])
})

test('the status line of a project that was not read yet claims no counts', () => {
  expect(
    statusText([
      { repo: 'alpha', merged: 0, total: 0, status: { state: 'idle', text: 'not read yet' }, neverRead: true },
    ]),
  ).toBe('alpha: steps not read yet; idle: not read yet')
})
