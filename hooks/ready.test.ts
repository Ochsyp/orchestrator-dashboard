import { expect, test } from 'claude-code/testing'

import { areChecksRunning, isOnlyUnchecked, readyOf, saysReadyToMerge } from './ready'
import type { Changelog, CheckStart, Checks, ReadyReport } from '../types'

const pr = (checks: Checks = 'SUCCESS', author = 'alex') => ({
  number: 7,
  headOid: 'abc123',
  checks,
  author,
})
const report = (part: Partial<ReadyReport> = {}): ReadyReport => ({
  pr: 7,
  headOid: 'abc123',
  review: 'clean',
  privacy: 'clean',
  at: 1,
  ...part,
})
const changelog = (part: Partial<Changelog> = {}): Changelog => ({
  pr: 7,
  headOid: 'abc123',
  has: true,
  ...part,
})

const states = (ready: ReturnType<typeof readyOf>) =>
  Object.fromEntries(ready.parts.map(part => [part.name, part.state]))

test('a pull request is ready when checks, review, changelog and privacy all hold', () => {
  const ready = readyOf(pr(), report(), changelog())

  expect(ready.isReady).toBe(true)
  expect(ready.parts.map(part => part.name)).toEqual(['Checks', 'Review', 'Changelog', 'Privacy'])
  expect(ready.parts.every(part => part.state === 'ok')).toBe(true)
})

test('each part alone keeps a pull request from being ready', () => {
  // One part not ok at a time, every other part ok.
  expect(readyOf(pr('PENDING'), report(), changelog()).isReady).toBe(false)
  expect(readyOf(pr('FAILURE'), report(), changelog()).isReady).toBe(false)
  expect(readyOf(pr(), report({ review: 'blocking' }), changelog()).isReady).toBe(false)
  expect(readyOf(pr(), report({ review: null }), changelog()).isReady).toBe(false)
  expect(readyOf(pr(), report(), changelog({ has: false })).isReady).toBe(false)
  expect(readyOf(pr(), report(), undefined).isReady).toBe(false)
  expect(readyOf(pr(), report({ privacy: 'findings' }), changelog()).isReady).toBe(false)
  expect(readyOf(pr(), report({ privacy: null }), changelog()).isReady).toBe(false)
})

test('with nothing reported, review and privacy are missing and it is not ready', () => {
  const ready = readyOf(pr(), undefined, changelog())

  expect(ready.isReady).toBe(false)
  expect(states(ready)).toEqual({ Checks: 'ok', Review: 'missing', Changelog: 'ok', Privacy: 'missing' })
  expect(ready.parts[1]?.text).toBe('not reviewed at this commit')
  expect(ready.parts[3]?.text).toBe('not checked at this commit')
})

test('a result reported for an older commit or another pull request counts as missing', () => {
  expect(states(readyOf(pr(), report({ headOid: 'old999' }), changelog()))).toMatchObject({
    Review: 'missing',
    Privacy: 'missing',
  })
  expect(states(readyOf(pr(), report({ pr: 6 }), changelog({ pr: 6 })))).toMatchObject({
    Review: 'missing',
    Changelog: 'missing',
    Privacy: 'missing',
  })
  expect(states(readyOf(pr(), report(), changelog({ headOid: 'old999' })))).toMatchObject({
    Changelog: 'missing',
  })
})

test('blocking findings, privacy findings and a missing changelog entry each fail their part', () => {
  const ready = readyOf(
    pr(),
    report({ review: 'blocking', privacy: 'findings' }),
    changelog({ has: false }),
  )

  expect(ready.isReady).toBe(false)
  expect(states(ready)).toEqual({ Checks: 'ok', Review: 'failed', Changelog: 'failed', Privacy: 'failed' })
})

test('one part reported and the other not: only the reported one counts', () => {
  expect(states(readyOf(pr(), report({ privacy: null }), changelog()))).toMatchObject({
    Review: 'ok',
    Privacy: 'missing',
  })
})

test('checks that fail, still run or never ran are told apart', () => {
  const part = (checks: Checks) => readyOf(pr(checks), report(), changelog()).parts[0]

  expect(part('FAILURE')).toEqual({ name: 'Checks', state: 'failed', text: 'failing' })
  expect(part('ERROR')).toMatchObject({ state: 'failed' })
  expect(part('PENDING')).toEqual({ name: 'Checks', state: 'missing', text: 'still running' })
  expect(part('EXPECTED')).toMatchObject({ state: 'missing', text: 'still running' })
  expect(part(null)).toEqual({ name: 'Checks', state: 'missing', text: 'none ran' })
})

const start = (part: Partial<CheckStart> = {}): CheckStart => ({
  pr: 7,
  headOid: 'abc123',
  hasStarted: false,
  at: 1,
  ...part,
})

test('failed checks of which GitHub started no job read "not started", not "failing"', () => {
  const ready = readyOf(pr('FAILURE'), report(), changelog(), start())

  expect(ready.parts[0]).toEqual({ name: 'Checks', state: 'missing', text: 'not started by GitHub' })
  expect(ready.isReady).toBe(false)
  expect(ready.isNotStarted).toBe(true)
  expect(readyOf(pr('ERROR'), report(), changelog(), start()).isNotStarted).toBe(true)
})

test('checks count as failing while nothing is known, when a job ran, and for a lookup of another commit', () => {
  for (const held of [undefined, start({ hasStarted: true }), start({ headOid: 'old999' }), start({ pr: 6 })]) {
    const ready = readyOf(pr('FAILURE'), report(), changelog(), held)

    expect(ready.parts[0]).toEqual({ name: 'Checks', state: 'failed', text: 'failing' })
    expect('isNotStarted' in ready).toBe(false)
  }
})

test('"not started" says nothing about checks that pass, still run or never ran', () => {
  expect(readyOf(pr('SUCCESS'), report(), changelog(), start()).isReady).toBe(true)
  expect(readyOf(pr('PENDING'), report(), changelog(), start()).parts[0]?.text).toBe('still running')
  expect(readyOf(pr(null), report(), changelog(), start()).parts[0]?.text).toBe('none ran')
  expect('isNotStarted' in readyOf(pr('SUCCESS'), report(), changelog(), start())).toBe(false)
})

test('checks run while GitHub has some queued or in progress, and not when it never started them', () => {
  expect(areChecksRunning(pr('PENDING'), undefined)).toBe(true)
  expect(areChecksRunning(pr('EXPECTED'), undefined)).toBe(true)
  for (const checks of ['SUCCESS', 'FAILURE', 'ERROR', null] as const) {
    expect(areChecksRunning(pr(checks), undefined)).toBe(false)
  }
  expect(areChecksRunning(pr('FAILURE'), start())).toBe(false)
})

test('only the checks are missing when GitHub started none and the other three parts hold', () => {
  expect(isOnlyUnchecked(readyOf(pr('FAILURE'), report(), changelog(), start()))).toBe(true)
  // A Dependabot pull request needs no changelog entry here either.
  expect(isOnlyUnchecked(readyOf(pr('FAILURE', 'app/dependabot'), report(), undefined, start()))).toBe(true)
  expect(isOnlyUnchecked(readyOf(pr('FAILURE'), report({ review: null }), changelog(), start()))).toBe(false)
  expect(isOnlyUnchecked(readyOf(pr('FAILURE'), report({ privacy: 'findings' }), changelog(), start()))).toBe(false)
  expect(isOnlyUnchecked(readyOf(pr('FAILURE'), report(), changelog({ has: false }), start()))).toBe(false)
  // Checks that really failed, or that pass: not this case.
  expect(isOnlyUnchecked(readyOf(pr('FAILURE'), report(), changelog(), start({ hasStarted: true })))).toBe(false)
  expect(isOnlyUnchecked(readyOf(pr(), report(), changelog()))).toBe(false)
  expect(isOnlyUnchecked(null)).toBe(false)
})

test('a pull request that waits for something has a fifth part and is not ready', () => {
  const wait = { pr: 7, reason: 'the stick check', at: 1 }
  const ready = readyOf(pr(), report(), changelog(), undefined, wait)

  expect(ready.parts.map(part => part.name)).toEqual(['Checks', 'Review', 'Changelog', 'Privacy', 'Waits for'])
  expect(ready.parts[4]).toEqual({ name: 'Waits for', state: 'missing', text: 'the stick check' })
  expect(ready.isReady).toBe(false)
  // The review part still says what the review found.
  expect(ready.parts[1]).toEqual({ name: 'Review', state: 'ok', text: 'no blocking findings' })
  // It is no case of "only the checks are missing" either.
  expect(isOnlyUnchecked(readyOf(pr('FAILURE'), report(), changelog(), start(), wait))).toBe(false)
})

test('a wait of another pull request, or none, adds nothing', () => {
  for (const wait of [undefined, { pr: 6, reason: 'x', at: 1 }]) {
    const ready = readyOf(pr(), report(), changelog(), undefined, wait)

    expect(ready.parts).toHaveLength(4)
    expect(ready.isReady).toBe(true)
  }
})

test('a Dependabot pull request needs no changelog entry', () => {
  for (const author of ['dependabot', 'dependabot[bot]', 'app/dependabot']) {
    const ready = readyOf(pr('SUCCESS', author), report(), undefined)

    expect(ready.parts[2]).toEqual({ name: 'Changelog', state: 'ok', text: 'not needed for Dependabot' })
    expect(ready.isReady).toBe(true)
  }
  expect(readyOf(pr('SUCCESS', 'dependabot-fan'), report(), undefined).parts[2]?.state).toBe('missing')
})

test('"ready to merge" is recognised in a status, and its opposite is not', () => {
  for (const text of ['ready to merge #7', '#7 is Ready for merging', 'ready  to  be merged', 'All four hold: ready to merge.']) {
    expect(saysReadyToMerge(text)).toBe(true)
  }
  for (const text of [
    '#7 not ready to merge: review missing',
    'almost ready to merge',
    "#7 isn't ready to merge yet",
    'never ready for merging without checks',
    'Plan for phase 6 is ready: answer its question',
    'all done except the checks',
  ]) {
    expect(saysReadyToMerge(text)).toBe(false)
  }
})

// A repository without any workflow: GitHub lists no checks for its pull
// requests, and never will. The lookup of the pull request's files says
// whether it adds a workflow of its own.
const bare = (checks: Checks = null, author = 'alex') => ({ ...pr(checks, author), hasWorkflows: false })
const touches = (touchesWorkflows: boolean, part: Partial<Changelog> = {}) =>
  changelog({ touchesWorkflows, ...part })

test('in a repository without workflows, no checks is all there is: the pull request can be ready', () => {
  const ready = readyOf(bare(), report(), touches(false))

  expect(ready.parts[0]).toEqual({ name: 'Checks', state: 'ok', text: 'this repository has none' })
  expect(ready.isReady).toBe(true)
  expect('isNotStarted' in ready).toBe(false)
  expect(isOnlyUnchecked(ready)).toBe(false)
})

test('a repository without workflows does not make the other parts hold', () => {
  expect(states(readyOf(bare(), undefined, touches(false)))).toEqual({
    Checks: 'ok',
    Review: 'missing',
    Changelog: 'ok',
    Privacy: 'missing',
  })
  expect(readyOf(bare(), report(), touches(false, { has: false })).isReady).toBe(false)
})

test('where the repository has workflows, or whether it has is not known, no checks stay "none ran"', () => {
  for (const one of [pr(null), { ...pr(null), hasWorkflows: true }]) {
    const ready = readyOf(one, report(), touches(false))

    expect(ready.parts[0]).toEqual({ name: 'Checks', state: 'missing', text: 'none ran' })
    expect(ready.isReady).toBe(false)
  }
})

test('a pull request that adds a workflow may still get checks: none yet is "none ran"', () => {
  const ready = readyOf(bare(), report(), touches(true))

  expect(ready.parts[0]).toEqual({ name: 'Checks', state: 'missing', text: 'none ran' })
  expect(ready.isReady).toBe(false)
})

test('while the files of the pull request at this commit are not known, no checks stay "none ran"', () => {
  for (const found of [
    undefined,
    changelog(),
    touches(false, { headOid: 'old999' }),
    touches(false, { pr: 6 }),
  ]) {
    expect(readyOf(bare(), report(), found).parts[0]?.text).toBe('none ran')
  }
  // Dependabot needs no changelog entry, but its files are still looked up.
  expect(readyOf(bare(null, 'dependabot[bot]'), report(), undefined).parts[0]?.text).toBe('none ran')
  expect(readyOf(bare(null, 'dependabot[bot]'), report(), touches(false)).isReady).toBe(true)
})

test('checks GitHub does list are read as always, workflows or not', () => {
  expect(readyOf(bare('SUCCESS'), report(), touches(false)).parts[0]?.text).toBe('pass')
  expect(readyOf(bare('PENDING'), report(), touches(false)).parts[0]?.text).toBe('still running')
  expect(readyOf(bare('FAILURE'), report(), touches(false)).parts[0]?.state).toBe('failed')
  expect(areChecksRunning(bare(), undefined)).toBe(false)
})
