import { expect, test } from 'claude-code/testing'

import { draftTryKey, failedDrafts, isStartDue, keepDraftStarts, keepDraftTries } from './starts'
import type { Checks, Draft, DraftStart } from '../types'

const MINUTE = 60_000
const NOW = 100 * MINUTE

// `oid` null: a draft read before the dashboard asked for its commit.
const draft = (checks: Checks, oid: string | null = 'tag111', tagName = 'v1.0.0'): Draft => ({
  tagName,
  checks,
  ...(oid === null ? {} : { oid }),
})
const held = (part: Partial<DraftStart> = {}): DraftStart => ({
  tag: 'v1.0.0',
  headOid: 'tag111',
  hasStarted: false,
  at: NOW,
  ...part,
})

test('an answer is asked for when none is held, "not started" again after five minutes, "started" after half an hour', () => {
  expect(isStartDue(undefined, NOW)).toBe(true)
  expect(isStartDue({ hasStarted: false, at: NOW - 4 * MINUTE }, NOW)).toBe(false)
  expect(isStartDue({ hasStarted: false, at: NOW - 5 * MINUTE }, NOW)).toBe(true)
  expect(isStartDue({ hasStarted: true, at: NOW - 29 * MINUTE }, NOW)).toBe(false)
  expect(isStartDue({ hasStarted: true, at: NOW - 30 * MINUTE }, NOW)).toBe(true)
})

test('only a shown draft whose checks read failed, with a commit to ask about, is looked into', () => {
  expect(
    failedDrafts([
      { repo: 'alpha', draft: draft('FAILURE') },
      { repo: 'beta', draft: draft('ERROR', 'tag222', 'v2.0.0') },
      { repo: 'gamma', draft: draft('SUCCESS') },
      { repo: 'delta', draft: draft('PENDING') },
      { repo: 'eps', draft: draft(null) },
      // Read before the dashboard asked for the commit: nothing to ask about.
      { repo: 'zeta', draft: draft('FAILURE', null) },
      { repo: 'eta', draft: null },
    ]),
  ).toEqual([
    { repo: 'alpha', tag: 'v1.0.0', oid: 'tag111' },
    { repo: 'beta', tag: 'v2.0.0', oid: 'tag222' },
  ])
})

test('an answer is kept under its repo and tag only while the draft still reads failed at that commit', () => {
  const failed = [{ repo: 'alpha', tag: 'v1.0.0', oid: 'tag111' }]
  const known = () => false
  const before = {
    'alpha@v1.0.0': held(),
    // The tag of this one points at another commit by now.
    'alpha@v0.9.0': held({ tag: 'v0.9.0', headOid: 'old999' }),
    // Gone, or no longer failed.
    'beta@v2.0.0': held({ tag: 'v2.0.0' }),
  }

  expect(keepDraftStarts(before, failed, known)).toEqual({ 'alpha@v1.0.0': held() })
  expect(keepDraftStarts({ 'alpha@v1.0.0': held({ headOid: 'tag000' }) }, failed, known)).toEqual({})
  // A repo GitHub did not answer for keeps what it has.
  expect(keepDraftStarts(before, [], repo => repo === 'beta')).toEqual({ 'beta@v2.0.0': held({ tag: 'v2.0.0' }) })
})

test('the count of tries is kept per draft and commit, and goes with the draft', () => {
  const one = { repo: 'alpha', tag: 'v1.0.0', oid: 'tag111' }

  expect(draftTryKey(one)).toBe('alpha@v1.0.0@tag111')
  const tries = { 'alpha@v1.0.0@tag111': 2, 'alpha@v1.0.0@old999': 4, 'beta@v2.0.0@tag222': 1 }
  expect(keepDraftTries(tries, [one], () => false)).toEqual({ 'alpha@v1.0.0@tag111': 2 })
  expect(keepDraftTries(tries, [], repo => repo === 'beta')).toEqual({ 'beta@v2.0.0@tag222': 1 })
})
