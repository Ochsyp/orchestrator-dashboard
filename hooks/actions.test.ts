import { expect, test } from 'claude-code/testing'

import type { Plan, Pr, RepoData } from '../types'
import { mayTestAlert, mergeCheck, parseAction, publishCheck, testAlertWait } from './actions'

const PLAN: Plan = { owner: 'o', clones: 'C:/clones', projects: [{ repo: 'alpha', steps: [] }] }

const pr = (part: Partial<Pr> = {}): Pr => ({
  number: 7,
  title: 'Phase 2',
  state: 'OPEN',
  headRefName: 'phase/2-x',
  mergedAt: null,
  createdAt: '2026-11-12T07:00:00Z',
  isDraft: false,
  checks: 'SUCCESS',
  mergeable: true,
  headOid: "abc123",
  isCrossRepository: false,
  author: "alex",
  ...part,
})

const repos = (one: Partial<Pr> = {}, error = false): Record<string, RepoData> => ({
  alpha: {
    error,
    prs: [pr(one)],
    branches: [],
    worktrees: [],
    releases: [],
    visibility: 'PRIVATE',
    hasMorePrs: false,
    mergeMethod: 'SQUASH',
  },
})

const NOW = 1_000_000

// A merge check with GitHub data that is 30 seconds old.
const check = (data: Record<string, RepoData>, repo: string, number: number, shown = 'abc123') =>
  mergeCheck(PLAN, data, repo, number, shown, NOW - 30_000, NOW)

test('a merge is refused when the GitHub data is more than two minutes old, or missing', () => {
  const stale = "The dashboard's GitHub data is more than two minutes old. Wait for the next refresh and try again."

  expect(mergeCheck(PLAN, repos(), 'alpha', 7, 'abc123', NOW - 121_000, NOW)).toEqual({
    ok: false,
    reason: stale,
    isTransient: true,
  })
  expect(mergeCheck(PLAN, repos(), 'alpha', 7, 'abc123', null, NOW)).toEqual({
    ok: false,
    reason: stale,
    isTransient: true,
  })
  expect(mergeCheck(PLAN, repos(), 'alpha', 7, 'abc123', NOW - 119_000, NOW).ok).toBe(true)
})

test('a merge is refused when the clock went back since the GitHub data was read', () => {
  // The data's age cannot be known then: it may be far older than it looks.
  expect(mergeCheck(PLAN, repos(), 'alpha', 7, 'abc123', NOW + 60_000, NOW)).toEqual({
    ok: false,
    reason: "The dashboard's GitHub data is more than two minutes old. Wait for the next refresh and try again.",
    isTransient: true,
  })
})

test('a merge is refused when the pull request has a new commit since the page showed it', () => {
  // The user confirmed what the page showed for one commit. A push since
  // then means the box described something else than what would be merged.
  expect(check(repos({ headOid: 'new999' }), 'alpha', 7, 'abc123')).toEqual({
    ok: false,
    reason:
      'alpha #7 has a new commit since the page showed it. Look at the card again before you merge.',
  })
  expect(check(repos({ headOid: 'new999' }), 'alpha', 7, 'new999')).toMatchObject({
    ok: true,
    headOid: 'new999',
  })
})

test('a pull request from another repository is never merged from the dashboard', () => {
  expect(check(repos({ isCrossRepository: true }), 'alpha', 7)).toEqual({
    ok: false,
    reason: 'alpha #7 comes from another repository and cannot be merged from the dashboard.',
  })
})

test('every open pull request the dashboard shows can be merged, each at the commit it was shown with', () => {
  const two = repos()
  two.alpha?.prs.push(pr({ number: 8, headOid: 'def456' }))
  two.alpha?.prs.push(pr({ number: 9, headOid: 'bot999', author: 'dependabot[bot]' }))

  // The page shows each of them with its own commit and ready lines.
  expect(check(two, 'alpha', 7).ok).toBe(true)
  expect(check(two, 'alpha', 8, 'def456')).toMatchObject({ ok: true, headOid: 'def456', title: 'Phase 2' })
  expect(check(two, 'alpha', 9, 'bot999').ok).toBe(true)
  // Not with the commit of another one.
  expect(check(two, 'alpha', 8, 'abc123')).toEqual({
    ok: false,
    reason: 'alpha #8 has a new commit since the page showed it. Look at the card again before you merge.',
  })
  // One that was merged from here a moment ago is not on the page any more,
  // though GitHub may still call it open.
  expect(mergeCheck(PLAN, two, 'alpha', 8, 'def456', NOW - 30_000, NOW, ['alpha#8'])).toEqual({
    ok: false,
    reason: 'alpha #8 is not a pull request the dashboard shows.',
  })
})

test('an idea click names the idea and take or not now', () => {
  const click = (part: Record<string, unknown>) => parseAction(JSON.stringify({ type: 'idea', id: 'i3', action: 'take', ...part }))

  expect(click({})).toEqual({ type: 'idea', id: 'i3', action: 'take' })
  expect(click({ action: 'notnow' })).toEqual({ type: 'idea', id: 'i3', action: 'notnow' })
  // Nothing else is an idea click: another word, no id, an id that is no text or far too long.
  expect(click({ action: 'maybe' })).toBe(null)
  expect(click({ action: undefined })).toBe(null)
  expect(click({ id: '' })).toBe(null)
  expect(click({ id: 3 })).toBe(null)
  expect(click({ id: 'i'.repeat(41) })).toBe(null)
})

test('a step click names its checklist, the step and done or skip', () => {
  const click = (part: Record<string, unknown>) =>
    parseAction(JSON.stringify({ type: 'step', checklist: 'c1', step: 2, action: 'done', ...part }))

  expect(click({})).toEqual({ type: 'step', checklist: 'c1', step: 2, action: 'done' })
  expect(click({ action: 'skip' })?.type).toBe('step')
  expect(click({ action: 'undo' })).toBeNull()
  expect(click({ step: 0 })).toBeNull()
  expect(click({ step: 1.5 })).toBeNull()
  expect(click({ step: '2' })).toBeNull()
  expect(click({ checklist: '' })).toBeNull()
  expect(click({ checklist: 7 })).toBeNull()
})

test('a step can also be marked as not working, with a line on what happened', () => {
  const click = (part: Record<string, unknown>) =>
    parseAction(JSON.stringify({ type: 'step', checklist: 'c1', step: 2, action: 'failed', ...part }))

  expect(click({})).toEqual({ type: 'step', checklist: 'c1', step: 2, action: 'failed' })
  expect(click({ note: '  It said: access denied.  ' })).toEqual({
    type: 'step', checklist: 'c1', step: 2, action: 'failed', note: 'It said: access denied.',
  })
  // Nothing typed is no note; a note that is no text or far too long is no click.
  expect(click({ note: '   ' })).toEqual({ type: 'step', checklist: 'c1', step: 2, action: 'failed' })
  expect(click({ note: 7 })).toBeNull()
  expect(click({ note: 'x'.repeat(2001) })).toBeNull()
  // A note belongs to "did not work" only.
  expect(parseAction('{"type":"step","checklist":"c1","step":2,"action":"done","note":"fine"}')).toEqual({
    type: 'step', checklist: 'c1', step: 2, action: 'done',
  })
})

test('Done can carry the answer the step asked for', () => {
  const click = (part: Record<string, unknown>) =>
    parseAction(JSON.stringify({ type: 'step', checklist: 'c1', step: 2, action: 'done', ...part }))

  expect(click({ answer: '  12 passed\n0 failed ' })).toEqual({
    type: 'step', checklist: 'c1', step: 2, action: 'done', answer: '12 passed\n0 failed',
  })
  // Nothing typed is no answer; an answer that is no text or longer than the
  // page's box takes (4,000, about 40 lines of output) is no click.
  expect(click({ answer: '   ' })).toEqual({ type: 'step', checklist: 'c1', step: 2, action: 'done' })
  expect(click({ answer: 7 })).toBeNull()
  expect(click({ answer: 'x'.repeat(4001) })).toBeNull()
  expect(click({ answer: 'x'.repeat(4000) })?.type).toBe('step')
  // An answer belongs to Done only.
  expect(click({ action: 'skip', answer: 'x' })).toEqual({ type: 'step', checklist: 'c1', step: 2, action: 'skip' })
  expect(click({ action: 'failed', answer: 'x' })).toEqual({ type: 'step', checklist: 'c1', step: 2, action: 'failed' })
})

test('a run click names the step and the fingerprint of the command the page showed', () => {
  const click = (part: Record<string, unknown>) =>
    parseAction(JSON.stringify({ type: 'run', checklist: 'c1', step: 2, fingerprint: '0a1b2c3d', ...part }))

  expect(click({})).toEqual({ type: 'run', checklist: 'c1', step: 2, fingerprint: '0a1b2c3d', confirmed: false })
  // Only a plain true counts as the second confirm.
  expect(click({ confirmed: true })).toMatchObject({ confirmed: true })
  expect(click({ confirmed: 'yes' })).toMatchObject({ confirmed: false })
  expect(click({ fingerprint: '' })).toBeNull()
  expect(click({ fingerprint: 7 })).toBeNull()
  expect(click({ step: -1 })).toBeNull()
  // A page cannot hand in a command: only the stored one ever runs.
  expect(click({ command: 'Remove-Item C:\\ -Recurse' })).toEqual({
    type: 'run', checklist: 'c1', step: 2, fingerprint: '0a1b2c3d', confirmed: false,
  })
})

test('a Hold all click switches it on or off, nothing else', () => {
  expect(parseAction('{"type":"holdAll","on":true}')).toEqual({ type: 'holdAll', on: true })
  expect(parseAction('{"type":"holdAll","on":false}')).toEqual({ type: 'holdAll', on: false })
  expect(parseAction('{"type":"holdAll","on":"yes"}')).toBeNull()
  expect(parseAction('{"type":"holdAll"}')).toBeNull()
})

test('a publish click names one project and one tag, nothing else', () => {
  const click = (part: Record<string, unknown>) =>
    parseAction(JSON.stringify({ type: 'publish', repo: 'alpha', tag: 'v1.2.0', ...part }))

  expect(click({})).toEqual({ type: 'publish', repo: 'alpha', tag: 'v1.2.0' })
  // A page cannot hand in a command or a second yes: only repo and tag count.
  expect(click({ command: 'gh release delete v1.2.0', draft: true })).toEqual({
    type: 'publish', repo: 'alpha', tag: 'v1.2.0',
  })
  expect(click({ repo: '' })).toBeNull()
  expect(click({ repo: 7 })).toBeNull()
  expect(click({ tag: '' })).toBeNull()
  expect(click({ tag: 7 })).toBeNull()
  expect(click({ tag: 'v'.repeat(201) })).toBeNull()
  expect(click({ tag: 'v'.repeat(200) })?.type).toBe('publish')
  expect(parseAction('{"type":"publish","repo":"alpha"}')).toBeNull()
})

test('a drafted release may be published only when it is the one shown and its checks passed', () => {
  const withDrafts = (drafts: RepoData['drafts'], error = false): Record<string, RepoData> => ({
    alpha: { ...(repos({}, error).alpha as RepoData), drafts },
  })
  const ask = (data: Record<string, RepoData>, repo = 'alpha', tag = 'v1.2.0', published: string[] = []) =>
    publishCheck(PLAN, data, repo, tag, NOW - 30_000, NOW, published)
  const passed = withDrafts([
    { tagName: 'v1.2.0', checks: 'SUCCESS' },
    { tagName: 'v1.1.9', checks: 'SUCCESS' },
  ])
  const gone = { ok: false, reason: 'The drafted release of alpha that the page showed is not there any more.' }

  expect(ask(passed)).toEqual({ ok: true, owner: 'o' })
  // Only the one the card shows: an older draft has no button.
  expect(ask(passed, 'alpha', 'v1.1.9')).toEqual(gone)
  expect(ask(passed, 'alpha', 'v9.9.9')).toEqual(gone)
  expect(ask(withDrafts([]))).toEqual(gone)
  expect(ask(withDrafts(undefined))).toEqual(gone)
  // Published from here a moment ago: no second run, and the next draft is the shown one.
  expect(ask(passed, 'alpha', 'v1.2.0', ['alpha@v1.2.0'])).toEqual(gone)
  expect(ask(passed, 'alpha', 'v1.1.9', ['alpha@v1.2.0'])).toEqual({ ok: true, owner: 'o' })
  for (const checks of ['FAILURE', 'ERROR', 'PENDING', 'EXPECTED', null] as const) {
    expect(ask(withDrafts([{ tagName: 'v1.2.0', checks }]))).toEqual({
      ok: false,
      reason: 'The checks of alpha v1.2.0 have not passed, so it is not published from here.',
    })
  }
  expect(ask(passed, 'beta')).toEqual({ ok: false, reason: 'beta is not a project in the plan.' })
  expect(ask(withDrafts([{ tagName: 'v1.2.0', checks: 'SUCCESS' }], true))).toEqual({
    ok: false,
    reason: 'GitHub did not answer for alpha, so its releases are not known right now.',
    isTransient: true,
  })
})

test('a drafted release without a tag may be published only at the commit whose checks passed', () => {
  const target = '0123456789abcdef0123456789abcdef01234567'
  const data = (draft: NonNullable<RepoData['drafts']>[number]): Record<string, RepoData> => ({
    alpha: { ...(repos().alpha as RepoData), drafts: [draft] },
  })
  const ask = (one: NonNullable<RepoData['drafts']>[number]) =>
    publishCheck(PLAN, data(one), 'alpha', 'v1.2.0', NOW - 30_000, NOW)

  // The commit goes with the answer, so the publish makes the tag right there.
  expect(ask({ tagName: 'v1.2.0', checks: 'SUCCESS', oid: target, hasTag: false })).toEqual({
    ok: true,
    owner: 'o',
    target,
  })
  // A draft with a tag names no target: it is published by its tag, as before.
  expect(ask({ tagName: 'v1.2.0', checks: 'SUCCESS', oid: target })).toEqual({ ok: true, owner: 'o' })
  expect(ask({ tagName: 'v1.2.0', checks: null, hasTag: false }).ok).toBe(false)
  // Without the commit it cannot be pinned, so it is not published at all.
  expect(ask({ tagName: 'v1.2.0', checks: 'SUCCESS', hasTag: false }).ok).toBe(false)
})

test('a publish is refused when the GitHub data is more than two minutes old, or missing', () => {
  const data: Record<string, RepoData> = {
    alpha: { ...(repos().alpha as RepoData), drafts: [{ tagName: 'v1.2.0', checks: 'SUCCESS' }] },
  }
  const stale = "The dashboard's GitHub data is more than two minutes old. Wait for the next refresh and try again."

  expect(publishCheck(PLAN, data, 'alpha', 'v1.2.0', NOW - 121_000, NOW)).toEqual({ ok: false, reason: stale, isTransient: true })
  expect(publishCheck(PLAN, data, 'alpha', 'v1.2.0', null, NOW)).toEqual({ ok: false, reason: stale, isTransient: true })
  // A clock that went back since the read: the data's age cannot be known.
  expect(publishCheck(PLAN, data, 'alpha', 'v1.2.0', NOW + 60_000, NOW)).toEqual({ ok: false, reason: stale, isTransient: true })
  expect(publishCheck(PLAN, data, 'alpha', 'v1.2.0', NOW - 119_000, NOW).ok).toBe(true)
})

test('a restart click asks or cancels, nothing else', () => {
  expect(parseAction('{"type":"restart","want":"ask"}')).toEqual({ type: 'restart', want: 'ask' })
  expect(parseAction('{"type":"restart","want":"cancel"}')).toEqual({ type: 'restart', want: 'cancel' })
  expect(parseAction('{"type":"restart","want":"now"}')).toBeNull()
  expect(parseAction('{"type":"restart"}')).toBeNull()
})

test('a feature request and a message name one project and carry a text', () => {
  for (const type of ['request', 'message']) {
    const click = (part: Record<string, unknown>) =>
      parseAction(JSON.stringify({ type, repo: 'alpha', text: 'Add a dry run.', ...part }))

    expect(click({})).toEqual({ type, repo: 'alpha', text: 'Add a dry run.' })
    // The text is handed on as typed: its rules are checked where it is stored.
    expect(click({ text: ' One.\n\nTwo. ' })).toEqual({ type, repo: 'alpha', text: ' One.\n\nTwo. ' })
    expect(click({ text: '' })).toBeNull()
    expect(click({ text: 7 })).toBeNull()
    expect(click({ text: undefined })).toBeNull()
    expect(click({ text: 'x'.repeat(4001) })).toBeNull()
    expect(click({ text: 'x'.repeat(4000) })?.type).toBe(type)
    expect(click({ repo: '' })).toBeNull()
    expect(click({ repo: 7 })).toBeNull()
    // Nothing else rides along.
    expect(click({ state: 'built', id: 'r1' })).toEqual({ type, repo: 'alpha', text: 'Add a dry run.' })
  }
})

test('a new project click carries a name and what the project should do', () => {
  const click = (part: Record<string, unknown>) =>
    parseAction(JSON.stringify({ type: 'newproject', name: 'photo-sorter', text: 'Sort photos by date.', ...part }))

  expect(click({})).toEqual({ type: 'newproject', name: 'photo-sorter', text: 'Sort photos by date.' })
  expect(click({ name: '' })).toBeNull()
  expect(click({ name: 7 })).toBeNull()
  expect(click({ name: 'x'.repeat(101) })).toBeNull()
  expect(click({ text: '' })).toBeNull()
  expect(click({ text: null })).toBeNull()
  expect(click({ text: 'x'.repeat(4001) })).toBeNull()
  // A page cannot say where the project goes or that it is public.
  expect(click({ visibility: 'public', path: 'C:\\' })).toEqual({
    type: 'newproject', name: 'photo-sorter', text: 'Sort photos by date.',
  })
})

test('an answer action carries a decision id and the answer', () => {
  expect(parseAction('{"type":"answer","id":"d1","answer":" Approve "}')).toEqual({
    type: 'answer',
    id: 'd1',
    answer: 'Approve',
  })
})

test('a merge action carries a repo, a pull request number and the commit the page showed', () => {
  expect(parseAction('{"type":"merge","repo":"alpha","pr":7,"headOid":"abc123"}')).toEqual({
    type: 'merge',
    repo: 'alpha',
    pr: 7,
    headOid: 'abc123',
  })
  // Without the commit nobody can tell what the user was shown.
  expect(parseAction('{"type":"merge","repo":"alpha","pr":7}')).toBe(null)
  expect(parseAction('{"type":"merge","repo":"alpha","pr":7,"headOid":""}')).toBe(null)
  expect(parseAction('{"type":"merge","repo":"alpha","pr":7,"headOid":7}')).toBe(null)
})

test('opening a project and asking for older history are actions that name one project', () => {
  expect(parseAction('{"type":"seen","repo":"alpha"}')).toEqual({ type: 'seen', repo: 'alpha' })
  expect(parseAction('{"type":"older","repo":"alpha"}')).toEqual({ type: 'older', repo: 'alpha' })
  for (const bad of ['{"type":"seen"}', '{"type":"seen","repo":""}', '{"type":"older","repo":7}']) {
    expect(parseAction(bad)).toBeNull()
  }
})

test('anything that is not exactly one of the known actions is no action', () => {
  const bad = [
    '',
    '{',
    'null',
    '[]',
    '{"type":"delete","repo":"alpha"}',
    '{"type":"answer","id":"d1"}',
    '{"type":"answer","id":"d1","answer":""}',
    '{"type":"answer","id":"d1","answer":"   "}',
    '{"type":"answer","id":7,"answer":"x"}',
    `{"type":"answer","id":"d1","answer":"${'x'.repeat(2001)}"}`,
    '{"type":"merge","repo":"alpha","headOid":"abc123"}',
    '{"type":"merge","repo":"alpha","pr":"7","headOid":"abc123"}',
    '{"type":"merge","repo":"alpha","pr":0,"headOid":"abc123"}',
    '{"type":"merge","repo":"alpha","pr":1.5,"headOid":"abc123"}',
    '{"type":"merge","repo":7,"pr":7,"headOid":"abc123"}',
  ]

  for (const json of bad) {
    expect(parseAction(json)).toBe(null)
  }
})

test('an open pull request without conflicts may be merged, with the repo owner and method', () => {
  expect(check(repos(), 'alpha', 7)).toEqual({
    ok: true,
    owner: 'o',
    method: 'SQUASH',
    title: 'Phase 2',
    headOid: 'abc123',
  })
  // Failing or missing checks do not block: the page asked the user to confirm.
  expect(check(repos({ checks: 'FAILURE' }), 'alpha', 7).ok).toBe(true)
  expect(check(repos({ mergeable: null }), 'alpha', 7).ok).toBe(true)
})

test('a merge is refused, with the reason, when the pull request cannot be merged now', () => {
  expect(check(repos(), 'gamma', 7)).toEqual({
    ok: false,
    reason: 'gamma is not a project in the plan.',
  })
  expect(check(repos(), 'alpha', 8)).toEqual({
    ok: false,
    reason: 'alpha #8 is not an open pull request any more.',
  })
  expect(check(repos({ state: 'MERGED' }), 'alpha', 7)).toEqual({
    ok: false,
    reason: 'alpha #7 is not an open pull request any more.',
  })
  expect(check(repos({ isDraft: true }), 'alpha', 7)).toEqual({
    ok: false,
    reason: 'alpha #7 is still a draft.',
  })
  expect(check(repos({ mergeable: false }), 'alpha', 7)).toEqual({
    ok: false,
    reason: 'alpha #7 has conflicts.',
  })
  expect(check(repos({}, true), 'alpha', 7)).toEqual({
    ok: false,
    reason: 'GitHub did not answer for alpha, so its pull requests are not known right now.',
    isTransient: true,
  })
})

test('a priority action is accepted only for the three known values', () => {
  expect(parseAction('{"type":"priority","repo":"alpha","value":"first"}')).toEqual({
    type: 'priority',
    repo: 'alpha',
    value: 'first',
  })
  expect(parseAction('{"type":"priority","repo":"alpha","value":"hold"}')?.type).toBe('priority')
  expect(parseAction('{"type":"priority","repo":"alpha","value":"auto"}')?.type).toBe('priority')
  for (const bad of [
    '{"type":"priority","repo":"alpha","value":"now"}',
    '{"type":"priority","repo":"alpha"}',
    '{"type":"priority","value":"first"}',
    '{"type":"priority","repo":7,"value":"first"}',
    '{"type":"priority","repo":"","value":"first"}',
  ]) {
    expect(parseAction(bad)).toBeNull()
  }
})

// --- phase 8, part E: the test alert ----------------------------------------

test('a test alert is an action that carries nothing else', () => {
  expect(parseAction('{"type":"testAlert"}')).toEqual({ type: 'testAlert' })
  expect(parseAction('{"type":"testAlert","text":"mine"}')).toEqual({ type: 'testAlert' })
  expect(parseAction('{"type":"testalert"}')).toBeNull()
})

test('a test alert may go out once in thirty seconds', () => {
  expect(mayTestAlert(null, 1_000)).toBe(true)
  expect(mayTestAlert(1_000, 30_999)).toBe(false)
  expect(mayTestAlert(1_000, 31_000)).toBe(true)
  // A clock that went back must not lock the button for good.
  expect(mayTestAlert(50_000, 1_000)).toBe(true)
})

test('the wait before the next test alert is the rest of the thirty seconds, and nothing when one may go', () => {
  expect(testAlertWait(null, 1_000)).toBe(0)
  expect(testAlertWait(1_000, 1_000)).toBe(30_000)
  expect(testAlertWait(1_000, 21_000)).toBe(10_000)
  expect(testAlertWait(1_000, 31_000)).toBe(0)
  expect(testAlertWait(50_000, 1_000)).toBe(0)
})

test('a refusal that the next good read makes untrue says so', () => {
  const plan: Plan = { owner: 'o', clones: 'C:/clones', projects: [{ repo: 'alpha', steps: [] }] }
  const draft = { tagName: 'v1.0.0', checks: 'SUCCESS' as const }
  const withDraft = (error: boolean) => {
    const alpha = repos({ number: 1 }, error).alpha as RepoData

    return { alpha: { ...alpha, drafts: [draft] } }
  }
  const good = withDraft(false)
  const missed = withDraft(true)
  const old = NOW - 120_001

  expect(mergeCheck(plan, good, 'alpha', 1, 'abc123', old, NOW)).toMatchObject({ ok: false, isTransient: true })
  expect(mergeCheck(plan, missed, 'alpha', 1, 'abc123', NOW, NOW)).toMatchObject({ ok: false, isTransient: true })
  expect(publishCheck(plan, good, 'alpha', 'v1.0.0', old, NOW)).toMatchObject({ ok: false, isTransient: true })
  expect(publishCheck(plan, missed, 'alpha', 'v1.0.0', NOW, NOW)).toMatchObject({ ok: false, isTransient: true })
  // What a good read does not change keeps no such mark.
  expect('isTransient' in mergeCheck(plan, good, 'alpha', 2, 'abc123', NOW, NOW)).toBe(false)
  expect('isTransient' in mergeCheck(plan, good, 'alpha', 1, 'other', NOW, NOW)).toBe(false)
  expect('isTransient' in publishCheck(plan, good, 'alpha', 'v9.9.9', NOW, NOW)).toBe(false)
})
