import { expect, test } from 'claude-code/testing'

import {
  ciState,
  classify,
  derivedStatus,
  isSilent,
  latestRelease,
  matches,
  short,
  sinceItems,
  unmatched,
} from './plan'
import type { Checks, Pr, RepoData } from './plan'

const repo = (part: Partial<RepoData> = {}): RepoData => ({
  error: false,
  prs: [],
  branches: [],
  worktrees: [],
  releases: [],
  visibility: 'PRIVATE',
  hasMorePrs: false,
  mergeMethod: 'MERGE',
  ...part,
})

const pr = (part: Partial<Pr> = {}): Pr => ({
  number: 1,
  title: 'Title',
  state: 'OPEN',
  headRefName: 'phase/1-x',
  mergedAt: null,
  createdAt: '2026-11-01T00:00:00Z',
  isDraft: false,
  checks: null,
  mergeable: null,
  headOid: "abc123",
  isCrossRepository: false,
  author: "alex",
  ...part,
})

test('a branch belongs to a step by prefix or by contained text', () => {
  expect(matches({ name: 's', branch: 'phase/8-' }, 'phase/8-stop')).toBe(true)
  expect(
    matches(
      { name: 's', branch: ['chore/release-1.0.0', 'chore/release-v1.0.0'] },
      'chore/release-v1.0.0',
    ),
  ).toBe(true)
  expect(matches({ name: 's', contains: 'seal' }, 'feat/seal-x')).toBe(true)
  expect(matches({ name: 's' }, 'phase/1-x')).toBe(false)
  expect(matches({ name: 's', branch: 'phase/1-' }, 'phase/12-pack')).toBe(false)
})

test('a step marked done in the plan is done without a pull request', () => {
  expect(classify([{ name: 'A', done: true }], repo())).toEqual([
    { name: 'A', state: 'done', pr: null },
  ])
})

test('a merged pull request makes its step done', () => {
  const data = repo({ prs: [pr({ number: 7, state: 'MERGED', headRefName: 'phase/2-y' })] })

  expect(classify([{ name: 'B', branch: 'phase/2-' }], data)).toEqual([
    { name: 'B', state: 'done', pr: 7 },
  ])
})

test('an open pull request makes its step active', () => {
  const data = repo({ prs: [pr({ number: 8, headRefName: 'phase/3-z' })] })

  expect(classify([{ name: 'C', branch: 'phase/3-' }], data)).toEqual([
    { name: 'C', state: 'active', pr: 8 },
  ])
})

test('a merged pull request beats an open one, and the open one is named', () => {
  const data = repo({
    prs: [
      pr({ number: 5, state: 'MERGED', headRefName: 'phase/4-a' }),
      pr({ number: 9, state: 'OPEN', headRefName: 'phase/4-b' }),
    ],
  })

  expect(classify([{ name: 'D', branch: 'phase/4-' }], data)).toEqual([
    { name: 'D', state: 'done', pr: 9 },
  ])
})

test('a pushed or a checked-out branch alone makes its step active', () => {
  const step = [{ name: 'E', branch: 'phase/5-' }]

  expect(classify(step, repo({ branches: ['phase/5-q'] }))).toEqual([
    { name: 'E', state: 'active', pr: null },
  ])
  expect(classify(step, repo({ worktrees: ['phase/5-q'] }))).toEqual([
    { name: 'E', state: 'active', pr: null },
  ])
})

test('a closed, unmerged pull request counts for nothing', () => {
  const data = repo({ prs: [pr({ state: 'CLOSED', headRefName: 'phase/6-c' })] })

  expect(classify([{ name: 'F', branch: 'phase/6-' }], data)).toEqual([
    { name: 'F', state: 'planned', pr: null },
  ])
})

test('the checks of a pull request read as failing, green, running or none', () => {
  const of = (checks: Checks) => ciState(pr({ checks }))

  expect(of('FAILURE')).toBe('CI failing')
  expect(of('ERROR')).toBe('CI failing')
  expect(of('SUCCESS')).toBe('CI green')
  expect(of('PENDING')).toBe('CI running')
  expect(of('EXPECTED')).toBe('CI running')
  expect(of(null)).toBe('no CI')
})

test('a phase name is shortened to its number, other names stay whole', () => {
  expect(short('Phase 6: numbering and job order')).toBe('Phase 6')
  expect(short('Release 1.0.0')).toBe('Release 1.0.0')
})

test('status: a project GitHub has told nothing about is not read yet', () => {
  expect(derivedStatus([], repo({ error: true, neverRead: true }))).toEqual({
    state: 'idle',
    text: 'not read yet',
  })
})

test('status: an open pull request that is not a draft is your turn', () => {
  const data = repo({ prs: [pr({ number: 4, checks: 'SUCCESS' })] })

  expect(derivedStatus([], data)).toEqual({
    state: 'you',
    text: 'review #4, CI green',
  })
})

test('status: a draft pull request is not your turn yet', () => {
  const data = repo({ prs: [pr({ number: 4, isDraft: true })] })
  const steps = [{ name: 'Phase 8: stop quits', state: 'active' as const, pr: 4 }]

  expect(derivedStatus(steps, data)).toEqual({ state: 'working', text: 'Phase 8' })
})

test('status: nothing active names the next planned step', () => {
  const steps = [
    { name: 'Phase 8: stop', state: 'done' as const, pr: 3 },
    { name: 'Phase 9: release tooling', state: 'planned' as const, pr: null },
  ]

  expect(derivedStatus(steps, repo())).toEqual({ state: 'idle', text: 'next: Phase 9' })
})

test('status: every step done means the plan is complete', () => {
  const steps = [{ name: 'Phase 8: stop', state: 'done' as const, pr: 3 }]

  expect(derivedStatus(steps, repo())).toEqual({ state: 'idle', text: 'plan complete' })
})

test('since: merges, new pull requests and releases inside the window are listed', () => {
  const start = Date.parse('2026-11-11T12:00:00Z')
  const data = repo({
    prs: [
      pr({ number: 5, state: 'MERGED', mergedAt: '2026-11-12T06:00:00Z' }),
      pr({ number: 6, state: 'OPEN', createdAt: '2026-11-12T07:00:00Z' }),
      pr({ number: 2, state: 'MERGED', mergedAt: '2026-11-10T06:00:00Z' }),
      pr({ number: 3, state: 'OPEN', createdAt: '2026-11-09T07:00:00Z' }),
    ],
    releases: [
      { tagName: 'v1.0.3', publishedAt: '2026-11-12T08:00:00Z', isLatest: true },
      { tagName: 'v1.0.2', publishedAt: '2026-11-01T08:00:00Z', isLatest: false },
    ],
  })

  expect(sinceItems('repo', data, start)).toEqual([
    { at: '2026-11-12T06:00:00Z', text: 'repo: merged #5 Title' },
    { at: '2026-11-12T07:00:00Z', text: 'repo: opened #6 Title' },
    { at: '2026-11-12T08:00:00Z', text: 'repo: released v1.0.3' },
  ])
})

test('plan check: a phase branch that no step claims is reported, sorted', () => {
  const data = repo({
    prs: [
      pr({ headRefName: 'phase/9-x' }),
      pr({ headRefName: 'feat/x' }),
      pr({ state: 'CLOSED', headRefName: 'phase/7-old' }),
      pr({ state: 'MERGED', headRefName: 'phase/1-a' }),
    ],
    branches: ['phase/3-b'],
    worktrees: ['phase/2-c'],
  })

  expect(unmatched([{ name: 'A', branch: 'phase/1-' }], data)).toEqual([
    'phase/2-c',
    'phase/3-b',
    'phase/9-x',
  ])
})

test('the latest release is the flagged one, else the first, else none', () => {
  const a = { tagName: 'v1', publishedAt: null, isLatest: false }
  const b = { tagName: 'v2', publishedAt: null, isLatest: true }

  expect(latestRelease([a, b])).toBe('v2')
  expect(latestRelease([a])).toBe('v1')
  expect(latestRelease([])).toBe(null)
})

test('a step marked as the final check keeps the mark when classified, other steps get none', () => {
  const steps = classify(
    [
      { name: 'Phase 1', branch: 'phase/1-' },
      { name: 'Final check', branch: 'chore/final-check', verify: true },
      { name: 'Not a check', verify: false },
    ],
    repo(),
  )

  expect(steps).toEqual([
    { name: 'Phase 1', state: 'planned', pr: null },
    { name: 'Final check', state: 'planned', pr: null, verify: true },
    { name: 'Not a check', state: 'planned', pr: null },
  ])
})

test('status: only the final check open says so; it done too says the plan is verified', () => {
  const done = { name: 'Phase 8: stop', state: 'done' as const, pr: 3 }
  const check = (state: 'done' | 'active' | 'planned') => ({ name: 'Final check', state, pr: null, verify: true as const })

  expect(derivedStatus([done, check('planned')], repo())).toEqual({ state: 'idle', text: 'final check left' })
  expect(derivedStatus([done, check('done')], repo())).toEqual({ state: 'idle', text: 'plan verified' })
  // Another planned step comes first, even with the check done already.
  const planned = { name: 'Phase 9: release tooling', state: 'planned' as const, pr: null }
  expect(derivedStatus([planned, check('planned')], repo())).toEqual({ state: 'idle', text: 'next: Phase 9' })
  expect(derivedStatus([planned, check('done')], repo())).toEqual({ state: 'idle', text: 'next: Phase 9' })
  // The check in work reads as work, like any step.
  expect(derivedStatus([done, check('active')], repo())).toEqual({ state: 'working', text: 'Final check' })
  // Without a final check nothing changes.
  expect(derivedStatus([done], repo())).toEqual({ state: 'idle', text: 'plan complete' })
})

test('GitHub counts as not answering from the third missed read in a row', () => {
  expect(isSilent(repo())).toBe(false)
  expect(isSilent(repo({ error: true, missed: 2 }))).toBe(false)
  expect(isSilent(repo({ error: true, missed: 3 }))).toBe(true)
})
