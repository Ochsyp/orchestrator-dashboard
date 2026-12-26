import { expect, test } from 'claude-code/testing'

import {
  SINCE_WINDOW_MS,
  STATUS_MAX_AGE_MS,
  buildDashboard,
  draftKey,
  keepLast,
  mergeRepos,
  openPrs,
  parsePlan,
  shownDraft,
} from './model'
import type { Plan, Pr, RepoData } from './plan'

const NOW = Date.parse('2026-11-12T12:00:00Z')
const HOUR = 60 * 60 * 1000

const repo = (part: Partial<RepoData> = {}): RepoData => ({
  error: false,
  prs: [],
  branches: [],
  worktrees: [],
  releases: [],
  visibility: 'PRIVATE',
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

const PLAN: Plan = {
  owner: 'o',
  clones: 'C:/clones',
  projects: [
    {
      repo: 'alpha',
      note: 'The shared standard.',
      steps: [
        { name: 'Phase 1: hooks', branch: 'phase/1-' },
        { name: 'Phase 2: release', branch: 'phase/2-' },
      ],
    },
    { repo: 'beta', steps: [{ name: 'Phase 1: core', done: true }] },
  ],
}

const build = (part: Partial<Parameters<typeof buildDashboard>[0]> = {}) =>
  buildDashboard({
    plan: PLAN,
    repos: { alpha: repo(), beta: repo() },
    overrides: {},
    notes: [],
    activity: {},
    decisions: [],
    mergeErrors: {},
    mergedPrs: [],
    pc: null,
    pcAt: null,
    githubAt: NOW,
    usage: [],
    now: NOW,
    ...part,
  })

test('the board carries the requests of its projects, and the proposals that are still only a wish', () => {
  const request = { id: 'r1', project: 'alpha', text: 'Add a dry run.', state: 'saved' as const, askedAt: NOW, changedAt: NOW, note: null }
  const wish = { id: 'p1', name: 'photo-sorter', text: 'Sort photos by date.', askedAt: NOW }
  const board = build({
    requests: [request, { ...request, id: 'r2', project: 'gone-from-plan' }],
    proposals: [wish, { ...wish, id: 'p2', name: 'beta' }],
  })

  expect(board.requests).toEqual([request])
  expect(board.proposals).toEqual([wish])
  expect(build().requests).toEqual([])
  expect(build().proposals).toEqual([])
})

test('the board carries the ideas that are still open: those of its projects and those for the setup', () => {
  const idea = { id: 'i1', project: 'alpha', kind: 'idea' as const, title: 'A dry run', text: 'List what would be copied.', askedAt: NOW, state: 'open' as const, answeredAt: null }
  const board = build({
    ideas: [
      idea,
      { ...idea, id: 'i2', project: '*', kind: 'proposal' as const },
      // Answered, or of a project that left the plan: not on the board.
      { ...idea, id: 'i3', state: 'taken' as const, answeredAt: NOW },
      { ...idea, id: 'i4', state: 'closed' as const, answeredAt: NOW },
      { ...idea, id: 'i5', project: 'gone-from-plan' },
    ],
  })

  expect(board.ideas?.map(one => one.id)).toEqual(['i1', 'i2'])
  expect(build().ideas).toEqual([])
  // An idea is an offer: it never makes a project wait on the user.
  expect(board.waiting).toEqual([])
})

test("each step carries what the project's plan text says about it, by its name", () => {
  const plan = {
    intro: 'Two phases.',
    sections: [
      // Capitals and spacing differ from the plan's "Phase 1: hooks".
      { name: 'phase 1:  HOOKS', text: 'Installs the hooks.' },
      { name: 'Later idea', text: 'A web view.' },
      { name: 'Phase 9: gone', text: '' },
    ],
  }
  const row = build({ projectFiles: { alpha: { summary: null, lines: [], hasOlder: false, plan } } }).rows.find(
    one => one.repo === 'alpha',
  )

  expect(row?.steps.find(step => step.name === 'Phase 1: hooks')?.detail).toBe('Installs the hooks.')
  // A step the text says nothing about has no such field.
  expect(row?.steps.filter(step => 'detail' in step).map(step => step.name)).toEqual(['Phase 1: hooks'])
  expect(row?.planIntro).toBe('Two phases.')
  // A section that matches no step is kept apart; an empty one says nothing.
  expect(row?.planExtras).toEqual([{ name: 'Later idea', text: 'A web view.' }])
})

test('a row carries its numbers: per step, per history line, and in all', () => {
  const merged = Date.parse('2026-11-12T08:00:00Z')
  const lines = [
    { at: merged + 3 * HOUR, kind: 'step' as const, text: 'second' },
    { at: merged + HOUR, kind: 'step' as const, text: 'first' },
  ]
  const row = build({
    repos: {
      alpha: repo({
        prs: [
          pr({ number: 1, state: 'MERGED', createdAt: '2026-11-12T06:00:00Z', mergedAt: '2026-11-12T08:00:00Z' }),
          pr({ number: 2, headRefName: 'phase/2-y', createdAt: '2026-11-12T11:00:00Z' }),
        ],
      }),
      beta: repo(),
    },
    projectFiles: {
      alpha: { summary: null, lines, hasOlder: false, usage: [[merged + 2 * HOUR, 0, 500, 9000, 40]] },
    },
    prFacts: { 'alpha#2': { readyAt: null, rounds: 3 } },
  }).rows.find(one => one.repo === 'alpha')

  expect(row?.steps.map(step => step.stats)).toEqual([
    ['pull request open 2 h'],
    ['4 h so far', 'pull request open 1 h', '3 review rounds', 'out 500 · new in 40 · cached 9k'],
  ])
  expect(row?.historyStats).toEqual([['took 2 h', 'out 500 · new in 40 · cached 9k'], []])
  expect(row?.totals).toEqual({ tokens: 'out 500 · new in 40 · cached 9k', since: '2 h' })

  // Without counts and pull requests there is nothing to say.
  const bare = build().rows.find(one => one.repo === 'alpha')
  expect(bare?.steps.some(step => 'stats' in step)).toBe(false)
  expect(bare?.historyStats).toEqual([])
  expect(bare?.totals).toBe(null)
})

test('a row carries every open pull request, each with its own ready check, look, findings and merge error', () => {
  const look = { body: 'What it does.', files: [{ path: 'CHANGELOG.md', additions: 2, deletions: 0 }], fileCount: 1, additions: 2, deletions: 0 }
  const data = repo({
    mergeMethod: 'SQUASH',
    prs: [
      pr({ number: 9, author: 'dependabot[bot]', headOid: 'bot999', checks: 'SUCCESS', title: 'Bump x' }),
      pr({ number: 8, headOid: 'own888', checks: 'SUCCESS', headRefName: 'fix/other' }),
      pr({ number: 7, headOid: 'own777', checks: 'SUCCESS', mergeable: false }),
    ],
  })
  const board = build({
    repos: { alpha: data, beta: repo() },
    // Reported and looked up for the Dependabot one and for #8, the latter at an older commit.
    ready: {
      'alpha#9': { pr: 9, headOid: 'bot999', review: 'clean', privacy: 'clean', at: NOW, findings: ['Nothing blocking.'] },
      'alpha#8': { pr: 8, headOid: 'old000', review: 'clean', privacy: 'clean', at: NOW, findings: ['An old finding.'] },
    },
    changelogs: {
      'alpha#9': { pr: 9, headOid: 'bot999', has: true, look },
      'alpha#8': { pr: 8, headOid: 'old000', has: true, look },
    },
    mergeErrors: { 'alpha#7': 'alpha #7 has conflicts.', 'alpha#3': 'alpha #3 is not an open pull request any more.' },
  })
  const row = board.rows.find(one => one.repo === 'alpha')

  expect(row?.pulls?.map(one => one.pr.number)).toEqual([8, 7, 9])
  expect(row?.pulls?.map(one => one.ready.isReady)).toEqual([false, false, true])
  expect(row?.pulls?.[2]).toMatchObject({
    pr: { number: 9, title: 'Bump x', author: 'dependabot[bot]', method: 'SQUASH', headOid: 'bot999', isGreen: true },
    look,
    findings: ['Nothing blocking.'],
    mergeError: null,
  })
  // What was said and looked up for another commit counts for nothing.
  expect(row?.pulls?.[0]).toMatchObject({ look: null, findings: [], mergeError: null })
  expect(row?.pulls?.[1]).toMatchObject({ pr: { hasConflicts: true }, mergeError: 'alpha #7 has conflicts.' })
  // The row's own fields are those of the first one.
  expect(row?.pr).toEqual(row?.pulls?.[0]?.pr)
  expect(row?.ready).toEqual(row?.pulls?.[0]?.ready)
  // A failed merge of a pull request that is no longer open still shows, on
  // the row and with its number, so it is not read as the first one's.
  expect(row?.mergeError).toBe('#3: alpha #3 is not an open pull request any more.')
  // The first one is not ready, but another one is: that is the user's turn.
  expect(row?.status).toEqual({ state: 'you', text: '#9 is ready to merge' })
  expect(board.waiting).toEqual(['alpha'])

  // No open pull request: an empty list, and nothing to merge.
  const bare = build().rows.find(one => one.repo === 'alpha')
  expect(bare?.pulls).toEqual([])
  // The first one's own failure stands before one of a pull request that is gone.
  const both = build({
    repos: { alpha: data, beta: repo() },
    mergeErrors: { 'alpha#3': 'gone', 'alpha#8': 'its own' },
  }).rows.find(one => one.repo === 'alpha')
  expect(both?.mergeError).toBe('its own')
})

test("a project's merge failures are its own, also when another project's name starts the same", () => {
  const plan = { ...PLAN, projects: [...PLAN.projects, { repo: 'alpha-x', steps: [] }] }
  const board = build({
    plan,
    repos: { alpha: repo(), beta: repo(), 'alpha-x': repo() },
    mergeErrors: { 'alpha-x#2': 'only for alpha-x' },
  })

  expect(board.rows.find(one => one.repo === 'alpha')?.mergeError).toBe(null)
  expect(board.rows.find(one => one.repo === 'alpha-x')?.mergeError).toBe('#2: only for alpha-x')
})

test('when the first pull request needs a fix and another one is ready, the status says both', () => {
  const data = repo({
    prs: [
      pr({ number: 8, headOid: 'own888', checks: 'FAILURE' }),
      pr({ number: 9, author: 'dependabot[bot]', headOid: 'bot999', checks: 'SUCCESS' }),
    ],
  })
  const inputs = {
    repos: { alpha: data, beta: repo() },
    ready: { 'alpha#9': { pr: 9, headOid: 'bot999', review: 'clean' as const, privacy: 'clean' as const, at: NOW } },
    changelogs: { 'alpha#9': { pr: 9, headOid: 'bot999', has: true } },
  }
  const row = build(inputs).rows.find(one => one.repo === 'alpha')

  expect(row?.status.state).toBe('you')
  expect(row?.status.text.startsWith('#9 is ready to merge · #8 needs a fix: checks')).toBe(true)
  // What the orchestrator reported stays on top of both.
  const reported = build({ ...inputs, overrides: { alpha: { state: 'working', text: 'Fixing #8', at: NOW } } })
  expect(reported.rows.find(one => one.repo === 'alpha')?.status).toEqual({ state: 'working', text: 'Fixing #8' })
  expect(reported.waiting).toEqual([])
})

test('another ready pull request does not take the turn from the first one, and one with conflicts is not ready', () => {
  const said = (number: number, headOid: string) => ({ pr: number, headOid, review: 'clean' as const, privacy: 'clean' as const, at: NOW })
  const looked = (number: number, headOid: string) => ({ pr: number, headOid, has: true })
  const both = build({
    repos: {
      alpha: repo({ prs: [pr({ number: 8, headOid: 'own888', checks: 'SUCCESS' }), pr({ number: 7, headOid: 'own777', checks: 'SUCCESS' })] }),
      beta: repo(),
    },
    ready: { 'alpha#8': said(8, 'own888'), 'alpha#7': said(7, 'own777') },
    changelogs: { 'alpha#8': looked(8, 'own888'), 'alpha#7': looked(7, 'own777') },
  }).rows.find(one => one.repo === 'alpha')
  const single = build({
    repos: { alpha: repo({ prs: [pr({ number: 8, headOid: 'own888', checks: 'SUCCESS' })] }), beta: repo() },
    ready: { 'alpha#8': said(8, 'own888') },
    changelogs: { 'alpha#8': looked(8, 'own888') },
  }).rows.find(one => one.repo === 'alpha')

  expect(both?.pulls?.map(one => one.ready.isReady)).toEqual([true, true])
  expect(both?.status).toEqual(single?.status)
  expect(both?.status.state).toBe('you')

  // The second one is ready by its four parts but has conflicts: nobody's turn to merge.
  const conflicted = build({
    repos: {
      alpha: repo({ prs: [pr({ number: 8, headOid: 'own888', checks: 'PENDING' }), pr({ number: 7, headOid: 'own777', checks: 'SUCCESS', mergeable: false })] }),
      beta: repo(),
    },
    ready: { 'alpha#7': said(7, 'own777') },
    changelogs: { 'alpha#7': looked(7, 'own777') },
  }).rows.find(one => one.repo === 'alpha')
  expect(conflicted?.status.state).not.toBe('you')
})

test("the card shows the project's own pull request, with Dependabot's behind it", () => {
  const data = repo({
    prs: [
      pr({ number: 9, author: 'dependabot[bot]', headOid: 'bot999' }),
      pr({ number: 8, headOid: 'own888' }),
      pr({ number: 7, headOid: 'own777' }),
      pr({ number: 6, isDraft: true }),
      pr({ number: 5, isCrossRepository: true }),
      pr({ number: 4, state: 'MERGED' }),
    ],
  })

  // Own ones in GitHub's order, then Dependabot's; no draft, fork or merged one.
  expect(openPrs('alpha', data, []).map(one => one.number)).toEqual([8, 7, 9])
  // One merged from here a moment ago steps aside, and the next is shown.
  expect(openPrs('alpha', data, ['alpha#8']).map(one => one.number)).toEqual([7, 9])
  expect(openPrs('alpha', repo({ prs: [pr({ number: 9, author: 'app/dependabot' })] }), []).map(one => one.number)).toEqual([9])
  expect(openPrs('alpha', { ...data, error: true }, [])).toEqual([])
  expect(build({ repos: { alpha: data, beta: repo() } }).rows.find(row => row.repo === 'alpha')?.pr?.number).toBe(8)
})

test('a row carries the newest drafted release of its project, and none when there is none', () => {
  const board = build({
    repos: {
      alpha: repo({
        drafts: [
          { tagName: 'v1.2.0', checks: 'SUCCESS' },
          { tagName: 'v1.1.9', checks: null },
        ],
      }),
      beta: repo(),
    },
  })

  expect(board.rows.find(row => row.repo === 'alpha')?.draft).toEqual({ tagName: 'v1.2.0', checks: 'SUCCESS' })
  expect(board.rows.find(row => row.repo === 'beta')?.draft).toBe(undefined)
})

test("a row's draft carries whether GitHub started its checks, only for the commit that was asked about", () => {
  const draftWith = (draftStarts: Parameters<typeof buildDashboard>[0]['draftStarts']) =>
    build({
      repos: { alpha: repo({ drafts: [{ tagName: 'v1.2.0', checks: 'FAILURE', oid: 'tag111' }] }), beta: repo() },
      ...(draftStarts === undefined ? {} : { draftStarts }),
    }).rows.find(row => row.repo === 'alpha')?.draft
  const start = { tag: 'v1.2.0', headOid: 'tag111', hasStarted: false, at: NOW }

  expect(draftWith({ 'alpha@v1.2.0': start })).toEqual({ tagName: 'v1.2.0', checks: 'FAILURE', oid: 'tag111', hasStarted: false })
  // Asked about another commit, another tag, or not at all: nothing is known.
  for (const held of [{ 'alpha@v1.2.0': { ...start, headOid: 'old999' } }, { 'alpha@v1.1.0': { ...start, tag: 'v1.1.0' } }, undefined]) {
    expect(draftWith(held)).toEqual({ tagName: 'v1.2.0', checks: 'FAILURE', oid: 'tag111' })
  }
})

test('a draft published from here a moment ago is no longer shown, nor is one GitHub did not answer for', () => {
  const data = repo({
    drafts: [
      { tagName: 'v1.2.0', checks: 'SUCCESS' },
      { tagName: 'v1.1.9', checks: null },
    ],
  })

  expect(draftKey('alpha', 'v1.2.0')).toBe('alpha@v1.2.0')
  expect(shownDraft('alpha', data, [])?.tagName).toBe('v1.2.0')
  // GitHub can list it as a draft for a moment longer: the next one shows.
  expect(shownDraft('alpha', data, ['alpha@v1.2.0'])?.tagName).toBe('v1.1.9')
  // Another project's tag of the same name hides nothing here.
  expect(shownDraft('alpha', data, ['beta@v1.2.0'])?.tagName).toBe('v1.2.0')
  expect(shownDraft('alpha', data, ['alpha@v1.2.0', 'alpha@v1.1.9'])).toBeNull()
  expect(shownDraft('alpha', repo(), [])).toBeNull()
  // The last known state may no longer be true.
  expect(shownDraft('alpha', { ...data, error: true }, [])).toBeNull()

  const board = build({ repos: { alpha: data, beta: repo() }, publishedDrafts: ['alpha@v1.2.0'] })

  expect(board.rows.find(row => row.repo === 'alpha')?.draft?.tagName).toBe('v1.1.9')
})

test("the app's sessions reach the board as they were handed in, and are absent until then", () => {
  const sessions = {
    at: NOW - 60_000,
    sessions: [{ project: 'alpha', title: 'alpha: phase 2', state: 'idle' as const, lastActivityAt: null }],
  }

  expect(build({ sessions }).sessions).toEqual(sessions)
  expect('sessions' in build()).toBe(false)
  expect('sessions' in build({ sessions: null })).toBe(false)
})

test('why a Publish click did nothing stands on its project\'s row, and on no other', () => {
  const board = build({
    repos: { alpha: repo(), beta: repo() },
    publishErrors: { alpha: 'gh ended with code 1' },
  })

  expect(board.rows.find(row => row.repo === 'alpha')?.publishError).toBe('gh ended with code 1')
  expect('publishError' in (board.rows.find(row => row.repo === 'beta') ?? {})).toBe(false)
})

test("a row's release date is the date of the release it names, and none without one", () => {
  const board = build({
    repos: {
      // GitHub flags an older release as latest: the row names it, with its date.
      alpha: repo({
        releases: [
          { tagName: 'v2.0.0', publishedAt: '2026-11-05T00:00:00Z', isLatest: false },
          { tagName: 'v1.9.0', publishedAt: '2026-11-03T00:00:00Z', isLatest: true },
        ],
      }),
      beta: repo(),
    },
  })

  expect(board.rows.find(row => row.repo === 'alpha')).toMatchObject({
    release: 'v1.9.0',
    releaseAt: '2026-11-03T00:00:00Z',
  })
  expect(board.rows.find(row => row.repo === 'beta')).toMatchObject({ release: null, releaseAt: null })
})

test('rows follow the plan and count merged steps', () => {
  const board = build({
    repos: {
      alpha: repo({
        visibility: 'PUBLIC',
        prs: [pr({ number: 3, state: 'MERGED', mergedAt: '2026-11-01T00:00:00Z' })],
        releases: [{ tagName: 'v1.0.0', publishedAt: '2026-11-02T00:00:00Z', isLatest: true }],
      }),
      beta: repo(),
    },
  })

  expect(board.rows.map(row => row.repo)).toEqual(['alpha', 'beta'])
  expect(board.rows[0]).toEqual({
    repo: 'alpha',
    visibility: 'PUBLIC',
    release: 'v1.0.0',
    // When that release was published, for the Released tile.
    releaseAt: '2026-11-02T00:00:00Z',
    note: 'The shared standard.',
    steps: [
      // A step with a pull request says what it took.
      { name: 'Phase 1: hooks', state: 'done', pr: 3, stats: ['pull request open under a minute'] },
      { name: 'Phase 2: release', state: 'planned', pr: null },
    ],
    merged: 1,
    total: 2,
    status: { state: 'idle', text: 'next: Phase 2' },
    badge: 'idle',
    statusAt: null,
    activity: [],
    pr: null,
    // No open pull request.
    pulls: [],
    mergeError: null,
    priority: 'auto',
    group: 'auto',
    left: 1,
    workable: 1,
    waitsOn: null,
    ready: null,
    summary: null,
    // No plan text: nothing to say about the steps beyond their names.
    planIntro: null,
    planExtras: [],
    history: [],
    // No history and no counted tokens: no figures.
    historyStats: [],
    totals: null,
    week: null,
    hasOlder: false,
    unread: 0,
    seenAt: null,
    look: null,
    findings: [],
  })
  expect(board.rows[1]?.note).toBe(null)
  expect(board.merged).toBe(2)
  expect(board.total).toBe(3)
  expect(board.error).toBe(null)
})

test('a project whose open pull request is not ready yet is not listed as waiting on you', () => {
  const board = build({ repos: { alpha: repo({ prs: [pr({ number: 4 })] }), beta: repo() } })

  expect(board.waiting).toEqual([])
})

test('a row carries the pull request its merge button would act on', () => {
  const board = build({
    repos: {
      alpha: repo({
        mergeMethod: 'SQUASH',
        prs: [
          pr({ number: 9, isDraft: true }),
          pr({ number: 4, title: 'Phase 1', checks: 'SUCCESS', mergeable: true }),
        ],
      }),
      beta: repo({ prs: [pr({ number: 2, checks: 'FAILURE', mergeable: false })] }),
    },
  })

  // The draft is skipped: a draft is not ready for a merge button.
  expect(board.rows[0]?.pr).toEqual({
    number: 4,
    title: 'Phase 1',
    author: 'alex',
    branch: 'phase/1-x',
    ci: 'CI green',
    isGreen: true,
    hasConflicts: false,
    method: 'SQUASH',
    headOid: 'abc123',
  })
  expect(board.rows[1]?.pr).toEqual({
    number: 2,
    title: 'Title',
    author: 'alex',
    branch: 'phase/1-x',
    ci: 'CI failing',
    isGreen: false,
    hasConflicts: true,
    method: 'MERGE',
    headOid: 'abc123',
  })
})

test('no merge button for a pull request from a fork, or one just merged from here', () => {
  const fork = build({
    repos: { alpha: repo({ prs: [pr({ number: 4, isCrossRepository: true })] }), beta: repo() },
  })
  const merged = build({
    repos: { alpha: repo({ prs: [pr({ number: 4 })] }), beta: repo() },
    mergedPrs: ['alpha#4'],
  })

  expect(fork.rows[0]?.pr).toBe(null)
  // GitHub can report a pull request as open for a minute after its merge.
  expect(merged.rows[0]?.pr).toBe(null)
})

test('a plan whose owner or repo name could be read as something else is refused', () => {
  const named = (owner: string, repoName: string) =>
    JSON.stringify({ owner, clones: 'c', projects: [{ repo: repoName, steps: [] }] })

  expect('error' in parsePlan(named('o', 'good-name_1.x'))).toBe(false)
  for (const [owner, repoName] of [['o/p', 'a'], ['o', 'a/b'], ['o', '-a'], ['o', 'a b'], ['', 'a']]) {
    expect('error' in parsePlan(named(owner ?? '', repoName ?? ''))).toBe(true)
  }
})

test('steps, a failed merge and decisions reach the board', () => {
  const decision = {
    id: 'd1',
    project: 'alpha',
    kind: 'plan' as const,
    question: 'Approve?',
    detail: null,
    options: ['Yes', 'No'],
    askedAt: NOW,
    answer: null,
    answeredAt: null,
  }
  const board = build({
    activity: { alpha: [{ text: 'Restore test passes', at: NOW - HOUR }] },
    // A merge of beta's pull request 4 failed; it is not open any more.
    mergeErrors: { 'beta#4': 'branch protection' },
    decisions: [decision],
  })

  expect(board.rows[0]?.activity).toEqual([{ text: 'Restore test passes', at: NOW - HOUR }])
  expect(board.rows[1]?.activity).toEqual([])
  expect(board.rows[0]?.mergeError).toBe(null)
  // It has no block of its own to stand beside, so the row names it.
  expect(board.rows[1]?.mergeError).toBe('#4: branch protection')
  expect(board.decisions).toEqual([decision])
})

test('a repo GitHub has told nothing about is not read yet, the others are unaffected', () => {
  const board = build({ repos: { beta: repo() } })

  expect(board.rows[0]?.status).toEqual({ state: 'idle', text: 'not read yet' })
  expect(board.failed).toEqual(['alpha'])
  expect(board.rows[1]?.status).toEqual({ state: 'idle', text: 'plan complete' })
})

test('a status the orchestrator reported wins while it is fresh', () => {
  const fresh = { state: 'working' as const, text: 'phase 2: tests', at: NOW - 5 * HOUR }
  const board = build({ overrides: { alpha: fresh } })

  expect(board.rows[0]?.status).toEqual({ state: 'working', text: 'phase 2: tests' })
  expect(board.rows[0]?.statusAt).toBe(NOW - 5 * HOUR)
})

test('a reported status older than six hours is ignored', () => {
  const old = { state: 'working' as const, text: 'phase 2: tests', at: NOW - 7 * HOUR }
  const board = build({ overrides: { alpha: old } })

  expect(STATUS_MAX_AGE_MS).toBe(6 * HOUR)
  expect(board.rows[0]?.status).toEqual({ state: 'idle', text: 'next: Phase 1' })
  expect(board.rows[0]?.statusAt).toBe(null)
})

test('since yesterday lists the last 24 hours across repos, newest first', () => {
  const board = build({
    repos: {
      alpha: repo({
        prs: [
          pr({ number: 5, state: 'MERGED', mergedAt: '2026-11-12T06:00:00Z' }),
          pr({ number: 2, state: 'MERGED', mergedAt: '2026-11-10T06:00:00Z' }),
        ],
      }),
      beta: repo({
        releases: [{ tagName: 'v2', publishedAt: '2026-11-12T08:00:00Z', isLatest: true }],
      }),
    },
  })

  expect(SINCE_WINDOW_MS).toBe(24 * HOUR)
  expect(board.since).toEqual(['beta: released v2', 'alpha: merged #5 Title'])
})

test('unclaimed phase branches are reported, and older pull requests that are not read', () => {
  const board = build({
    repos: {
      alpha: repo({ branches: ['phase/9-x'], older: 'failed' }),
      beta: repo({ older: 'reading' }),
    },
  })

  expect(board.drift).toEqual(['alpha: phase/9-x'])
  expect(board.warnings).toEqual([
    'alpha: GitHub did not answer for the older pull requests, so a step merged long ago may show as planned. It is asked again every minute.',
    'beta: the older pull requests are still being read; until then a step merged long ago may show as planned.',
  ])
})

test('notes, PC values and plan usage are passed through', () => {
  const board = build({
    notes: [{ text: 'check the server log', at: NOW - HOUR }],
    pc: { freeGb: 2.1, totalGb: 15.9, cpu: 87 },
    pcAt: NOW - 1000,
    usage: [{ name: '5-hour', percent: 42 }],
  })

  expect(board.notes).toEqual([{ text: 'check the server log', at: NOW - HOUR }])
  expect(board.pc).toEqual({ freeGb: 2.1, totalGb: 15.9, cpu: 87 })
  expect(board.pcAt).toBe(NOW - 1000)
  expect(board.githubAt).toBe(NOW)
  expect(board.usage).toEqual([{ name: '5-hour', percent: 42 }])
})

test('a plan that is not valid JSON or lacks its parts is an error, not a crash', () => {
  const broken = ['{', '7', '{"owner":"o"}', '{"owner":"o","clones":"c","projects":[{"repo":"a"}]}']

  for (const text of broken) {
    expect('error' in parsePlan(text)).toBe(true)
  }
  expect(parsePlan(JSON.stringify(PLAN))).toEqual(PLAN)
})

test('a plan whose steps are malformed is an error, so the board never throws on it', () => {
  const withSteps = (steps: unknown) =>
    JSON.stringify({ owner: 'o', clones: 'c', projects: [{ repo: 'a', steps }] })
  const broken = [
    withSteps([null]),
    withSteps([{}]),
    withSteps([{ name: 7 }]),
    withSteps([{ name: 'x', branch: null }]),
    withSteps([{ name: 'x', branch: [1] }]),
    withSteps([{ name: 'x', contains: 5 }]),
    withSteps([{ name: 'x', done: 'yes' }]),
  ]

  for (const text of broken) {
    expect('error' in parsePlan(text)).toBe(true)
  }
  expect('error' in parsePlan(withSteps([{ name: 'x', branch: ['a', 'b'], contains: 'c', done: true }]))).toBe(false)
})

test('a step may wait for steps of other projects, as one entry or a list', () => {
  const withWait = (waitsFor: unknown) =>
    JSON.stringify({
      owner: 'o',
      clones: 'c',
      projects: [{ repo: 'a', steps: [{ name: 'x', waitsFor }] }],
    })
  const one = { repo: 'b', step: 'Phase 2' }

  expect('error' in parsePlan(withWait(one))).toBe(false)
  expect('error' in parsePlan(withWait([one, { repo: 'c', step: 'Y' }]))).toBe(false)
  for (const bad of ['b', 7, null, { repo: 'b' }, { step: 'x' }, [{ repo: 1, step: 'x' }], [one, 'b']]) {
    expect('error' in parsePlan(withWait(bad))).toBe(true)
  }
})

const QUEUE_PLAN: Plan = {
  owner: 'o',
  clones: 'C:/clones',
  projects: [
    {
      repo: 'alpha',
      steps: [
        { name: 'Phase 1', branch: 'phase/1-' },
        { name: 'Phase 2', branch: 'phase/2-' },
      ],
    },
    { repo: 'beta', steps: [{ name: 'Phase 1', done: true }] },
    {
      repo: 'gamma',
      steps: [{ name: 'Adopt', branch: 'chore/adopt', waitsFor: { repo: 'alpha', step: 'Phase 2' } }],
    },
    { repo: 'delta', steps: [{ name: 'Phase 1', branch: 'phase/1-' }] },
  ],
}
const QUEUE_REPOS = { alpha: repo(), beta: repo(), gamma: repo(), delta: repo() }

test('rows come out in the order of work, with what is left and what a project waits for', () => {
  const board = build({ plan: QUEUE_PLAN, repos: QUEUE_REPOS })

  expect(board.rows.map(row => row.repo)).toEqual(['delta', 'alpha', 'gamma', 'beta'])
  expect(board.rows.map(row => row.group)).toEqual(['auto', 'auto', 'waiting', 'finished'])
  expect(board.rows.map(row => row.left)).toEqual([1, 2, 1, 0])
  expect(board.rows.map(row => row.workable)).toEqual([1, 2, 0, 0])
  expect(board.rows[2]?.waitsOn).toBe('alpha: Phase 2')
  expect(board.rows.every(row => row.priority === 'auto')).toBe(true)
})

test("the user's priority beats the automatic order", () => {
  const board = build({
    plan: QUEUE_PLAN,
    repos: QUEUE_REPOS,
    priorities: { alpha: 'first', delta: 'hold' },
  })

  expect(board.rows.map(row => row.repo)).toEqual(['alpha', 'gamma', 'delta', 'beta'])
  expect(board.rows[0]?.priority).toBe('first')
  expect(board.rows[2]?.group).toBe('hold')
})

test('a wait the plan cannot follow shows under the plan check and hides no project', () => {
  const plan: Plan = {
    ...QUEUE_PLAN,
    projects: QUEUE_PLAN.projects.map(project =>
      project.repo === 'gamma'
        ? { ...project, steps: [{ name: 'Adopt', waitsFor: { repo: 'nowhere', step: 'X' } }] }
        : project,
    ),
  }
  const board = build({ plan, repos: QUEUE_REPOS })

  expect(board.rows).toHaveLength(4)
  expect(board.drift).toContain('gamma: "Adopt" waits for the unknown project "nowhere"')
})

test('a row carries the ready check of its pull request, and none without one', () => {
  const open = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const said = { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW } as const
  const board = build({
    repos: { alpha: repo({ prs: [open] }), beta: repo() },
    ready: { alpha: said },
    changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true } },
  })
  const pushed = build({
    repos: { alpha: repo({ prs: [{ ...open, headOid: 'new999' }] }), beta: repo() },
    ready: { alpha: said },
    changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true } },
  })

  expect(board.rows[0]?.ready?.isReady).toBe(true)
  expect(board.rows[0]?.pr?.headOid).toBe('abc123')
  expect(board.rows[1]?.ready).toBeNull()
  // A new push: what was reported for the old commit no longer counts.
  expect(pushed.rows[0]?.ready?.isReady).toBe(false)
  expect(pushed.rows[0]?.ready?.parts.map(part => part.state)).toEqual(['ok', 'missing', 'missing', 'missing'])
})

test('a row carries what each waiting step waits for, its summary, its history and what is unread', () => {
  const lines = [
    { at: NOW - 3 * HOUR, kind: 'step' as const, text: 'old step' },
    { at: NOW - HOUR, kind: 'merge' as const, text: 'Merged #7' },
    { at: NOW - 60_000, kind: 'step' as const, text: 'new step' },
  ]
  const board = build({
    plan: QUEUE_PLAN,
    repos: QUEUE_REPOS,
    projectFiles: {
      gamma: { summary: 'Adopts the standard.', lines, hasOlder: true },
    },
    seen: { gamma: NOW - 2 * HOUR },
  })
  const gamma = board.rows.find(row => row.repo === 'gamma')
  const alpha = board.rows.find(row => row.repo === 'alpha')

  expect(gamma?.steps).toEqual([
    { name: 'Adopt', state: 'planned', pr: null, waits: 'alpha: Phase 2' },
  ])
  expect(gamma?.summary).toBe('Adopts the standard.')
  expect(gamma?.history).toEqual(lines)
  expect(gamma?.hasOlder).toBe(true)
  // Two lines are newer than the user's last look, but the merge was the
  // user's own doing: only what the project did counts as unread.
  expect(gamma?.unread).toBe(1)
  expect(gamma?.seenAt).toBe(NOW - 2 * HOUR)
  // A project without files, and one the user has never opened: nothing unread.
  expect(alpha).toMatchObject({ summary: null, history: [], hasOlder: false, unread: 0 })
  expect(alpha?.steps.every(step => !('waits' in step))).toBe(true)
  expect(
    build({ plan: QUEUE_PLAN, repos: QUEUE_REPOS, projectFiles: { gamma: { summary: null, lines, hasOlder: false } } })
      .rows.find(row => row.repo === 'gamma')?.unread,
  ).toBe(0)
})

test('an open pull request is the user\'s turn only once its ready check holds', () => {
  const open = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const said = { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW } as const
  const changelogs = { alpha: { pr: 7, headOid: 'abc123', has: true } }
  const repos = { alpha: repo({ prs: [open] }), beta: repo() }
  const checking = build({ repos, changelogs })
  const ready = build({ repos, changelogs, ready: { alpha: said } })
  const running = build({ repos: { ...repos, alpha: repo({ prs: [{ ...open, checks: 'PENDING' }] }) }, changelogs, ready: { alpha: said } })

  // Review and privacy are not reported yet: still the project's work.
  expect(checking.rows[0]?.status).toEqual({ state: 'working', text: '#7 is not ready yet: review, privacy' })
  expect(checking.waiting).toEqual([])
  expect(running.rows[0]?.status).toEqual({ state: 'working', text: '#7 is not ready yet: checks' })
  expect(ready.rows[0]?.status.state).toBe('you')
  expect(ready.waiting).toEqual(['alpha'])
  // What the orchestrator reported is shown as it reported it.
  const reported = build({ repos, changelogs, overrides: { alpha: { state: 'you', text: 'answer the plan card', at: NOW } } })
  expect(reported.rows[0]?.status).toEqual({ state: 'you', text: 'answer the plan card' })
})

test('a pull request that waits for something is nobody\'s turn, and the line says what it waits for', () => {
  const open = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const said = { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW } as const
  const changelogs = { alpha: { pr: 7, headOid: 'abc123', has: true } }
  const repos = { alpha: repo({ prs: [open] }), beta: repo() }
  const waits = { 'alpha#7': { pr: 7, reason: 'the stick check', at: NOW } }
  const waiting = build({ repos, changelogs, ready: { alpha: said }, waits })

  expect(waiting.rows[0]?.status).toEqual({ state: 'working', text: '#7 is not ready yet: waits for the stick check' })
  expect(waiting.rows[0]?.ready?.parts.at(-1)).toEqual({ name: 'Waits for', state: 'missing', text: 'the stick check' })
  expect(waiting.waiting).toEqual([])
  // Nobody can do anything about it now, and nobody works on it: the badge
  // says that it waits, not that it is idle, also hours later and while
  // GitHub still runs checks.
  expect(waiting.rows[0]?.badge).toBe('blocked')
  const later = { 'alpha#7': { pr: 7, reason: 'the stick check', at: NOW - 30 * HOUR } }
  expect(build({ repos, changelogs, ready: { alpha: said }, waits: later }).rows[0]?.badge).toBe('blocked')
  const checking = { alpha: repo({ prs: [{ ...open, checks: 'PENDING' }] }), beta: repo() }
  expect(build({ repos: checking, changelogs, ready: { alpha: said }, waits }).rows[0]?.badge).toBe('blocked')
  // A session at work on it, or the wait lifted, ends the waiting.
  const running = { at: NOW, sessions: [{ project: 'alpha', title: 'alpha: work', state: 'running', lastActivityAt: NOW }] }
  expect(build({ repos, changelogs, ready: { alpha: said }, waits, sessions: running as never }).rows[0]?.badge).toBe('working')
  expect(build({ repos, changelogs, ready: { alpha: said } }).rows[0]?.badge).toBe('you')
  // With the review missing too, the wait is named first.
  expect(build({ repos, changelogs, waits }).rows[0]?.status.text).toBe(
    '#7 is not ready yet: waits for the stick check, review, privacy',
  )
  // A wait of a pull request that is not open is ignored.
  const gone = build({ repos, changelogs, ready: { alpha: said }, waits: { 'alpha#5': { pr: 5, reason: 'x', at: NOW } } })
  expect(gone.rows[0]?.status.state).toBe('you')
  expect(gone.rows[0]?.ready?.parts).toHaveLength(4)
})

test('a pull request with a failed part or a conflict needs a fix, and is nobody\'s turn to merge', () => {
  const open = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const changelogs = { alpha: { pr: 7, headOid: 'abc123', has: true } }
  const clean = { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW } as const
  const statusOf = (one: Partial<typeof open>, said: Record<string, unknown> = clean, logs = changelogs) =>
    build({
      repos: { alpha: repo({ prs: [{ ...open, ...one }] }), beta: repo() },
      changelogs: logs,
      ready: { alpha: said as never },
    }).rows[0]?.status

  expect(statusOf({ checks: 'FAILURE' })).toEqual({ state: 'error', text: '#7 needs a fix: checks' })
  expect(statusOf({}, { ...clean, review: 'blocking' })).toEqual({ state: 'error', text: '#7 needs a fix: review' })
  expect(statusOf({}, { ...clean, privacy: 'findings' })).toEqual({ state: 'error', text: '#7 needs a fix: privacy' })
  expect(statusOf({}, clean, { alpha: { pr: 7, headOid: 'abc123', has: false } })).toEqual({
    state: 'error',
    text: '#7 needs a fix: changelog',
  })
  // Everything holds, but it cannot be merged: not the user's turn either.
  expect(statusOf({ mergeable: false })).toEqual({ state: 'error', text: '#7 needs a fix: conflicts' })
  // A failed part outweighs one that is only missing.
  expect(statusOf({ checks: 'FAILURE' }, { ...clean, review: null })).toEqual({
    state: 'error',
    text: '#7 needs a fix: checks',
  })
  expect(statusOf({})?.state).toBe('you')
})

test('checks GitHub never started are not a fix the project owes: with the rest done it is the user\'s turn', () => {
  const open = pr({ number: 7, checks: 'FAILURE', headOid: 'abc123' })
  const changelogs = { alpha: { pr: 7, headOid: 'abc123', has: true } }
  const clean = { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW } as const
  const none = { 'alpha#7': { pr: 7, headOid: 'abc123', hasStarted: false, at: NOW } }
  const rowOf = (part: Record<string, unknown> = {}) =>
    build({
      repos: { alpha: repo({ prs: [open] }), beta: repo() },
      changelogs,
      ready: { alpha: clean },
      starts: none,
      ...part,
    })

  const done = rowOf()
  expect(done.rows[0]?.status).toEqual({
    state: 'you',
    text: "#7: all done except GitHub's checks, which never started",
  })
  expect(done.waiting).toEqual(['alpha'])
  expect(done.rows[0]?.ready?.isReady).toBe(false)
  expect(done.rows[0]?.ready?.parts[0]).toEqual({ name: 'Checks', state: 'missing', text: 'not started by GitHub' })
  // What the project still owes is named without the checks, which nobody can bring.
  expect(rowOf({ ready: {} }).rows[0]?.status).toEqual({
    state: 'working',
    text: '#7 is not ready yet: review, privacy (GitHub started no checks)',
  })
  expect(rowOf({ ready: { alpha: { ...clean, review: 'blocking' } } }).rows[0]?.status).toEqual({
    state: 'error',
    text: '#7 needs a fix: review (GitHub started no checks)',
  })
  // A job did run, nothing is known yet, or the answer is for an older commit: failing, as GitHub says.
  for (const starts of [
    { 'alpha#7': { pr: 7, headOid: 'abc123', hasStarted: true, at: NOW } },
    {},
    { 'alpha#7': { pr: 7, headOid: 'old999', hasStarted: false, at: NOW } },
  ]) {
    expect(rowOf({ starts }).rows[0]?.status).toEqual({ state: 'error', text: '#7 needs a fix: checks' })
  }
})

test('a row carries the look into its pull request and the review findings, for the same commit only', () => {
  const open = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const look = { body: 'Adds the checks.', additions: 4, deletions: 1, fileCount: 1, files: [{ path: 'a.py', additions: 4, deletions: 1 }] }
  const input = {
    ready: { alpha: { pr: 7, headOid: 'abc123', review: 'blocking', privacy: null, at: NOW, findings: ['Fix the guard.'] } as const },
    changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true, look } },
  }
  const board = build({ repos: { alpha: repo({ prs: [open] }), beta: repo() }, ...input })
  const pushed = build({
    repos: { alpha: repo({ prs: [{ ...open, headOid: 'new999' }] }), beta: repo() },
    ...input,
  })

  expect(board.rows[0]?.look).toEqual(look)
  expect(board.rows[0]?.findings).toEqual(['Fix the guard.'])
  expect(board.rows[1]).toMatchObject({ look: null, findings: [] })
  // After a push both describe a commit that is no longer the one shown.
  expect(pushed.rows[0]).toMatchObject({ look: null, findings: [] })
})

test('the slots count the projects reported as working, against the cap the PC allows', () => {
  const calm = Array.from({ length: 21 }, (_, index) => ({
    cpu: 30,
    freeGb: 6,
    at: NOW - (20 - index) * 15_000,
  }))
  const board = build({
    overrides: {
      alpha: { state: 'working', text: 'Phase 1', at: NOW - HOUR },
      beta: { state: 'working', text: 'old', at: NOW - 7 * HOUR },
    },
    pcHistory: calm,
  })

  // beta's report is too old to count; alpha's is fresh.
  expect(board.slots).toMatchObject({ cap: 7, working: 1, free: 6, mayStart: true })
  expect(build().slots).toMatchObject({ cap: 6, working: 0, isLoadKnown: false })
})

test('a repo GitHub failed for keeps its last good data, marked as failed', () => {
  const good = repo({ prs: [pr({ number: 9, state: 'MERGED' })], visibility: 'PUBLIC' })
  const merged = mergeRepos(
    { alpha: good },
    { alpha: repo({ error: true, visibility: 'UNKNOWN' }), beta: repo() },
    { alpha: ['phase/2-x'], beta: [] },
  )

  expect(merged.alpha).toEqual({ ...good, error: true, missed: 1, worktrees: ['phase/2-x'] })
  expect(merged.beta).toEqual(repo())
})

test('a repo that never answered stays a plain failure', () => {
  const merged = mergeRepos({}, { alpha: repo({ error: true }) }, {})

  expect(merged.alpha).toMatchObject({ error: true, prs: [], missed: 1, neverRead: true })
})

test('after a plan error the last good board stays, with the error on it', () => {
  const board = build()

  expect(keepLast(board, 'plan.json is not valid JSON').rows).toEqual(board.rows)
  expect(keepLast(board, 'plan.json is not valid JSON').error).toBe(
    'plan.json is not valid JSON',
  )
  expect(keepLast(null, 'x').rows).toEqual([])
  expect(keepLast(null, 'x').error).toBe('x')
})

test("a project has its week, and the board the week of all of them with the orchestrator's own tokens", () => {
  // NOW is Thursday 2026-11-12; its week began on Monday the 9th.
  const monday = Date.parse('2026-11-09T00:00:00Z')
  const value = build({
    projectFiles: {
      alpha: {
        summary: null,
        lines: [],
        hasOlder: false,
        usage: [
          [monday - HOUR, 0, 1000, 0, 0],
          [monday + HOUR, 0, 2000, 50_000, 3000],
        ],
      },
    },
    ownUsage: [[monday + 2 * HOUR, 0, 4000, 0, 1000]],
    tzOffset: 0,
  })

  expect(value.rows.find(one => one.repo === 'alpha')?.week).toBe(
    'This week: out 2k · new in 3k · cached 50k. Last week: out 1k · new in 0 · cached 0.',
  )
  expect(value.rows.find(one => one.repo === 'beta')?.week).toBe(null)
  // 2k + 3k of alpha and 4k + 1k of the orchestrator; last week alpha's 1k.
  expect(value.week).toEqual({ value: '10k', sub: 'cached 50k · last week 1k' })

  // Nothing counted yet still gives the tile its place.
  expect(build().week).toEqual({ value: '0', sub: 'nothing counted yet' })
})

test("a row carries the numbers of its week, for the first line of its window's history", () => {
  // NOW is Thursday 2026-11-12; its week began on Monday the 9th.
  const monday = Date.parse('2026-11-09T00:00:00Z')
  const value = build({
    projectFiles: {
      alpha: {
        summary: null,
        lines: [
          { at: monday + 2 * HOUR, kind: 'step', text: 'second' },
          { at: monday + HOUR, kind: 'step', text: 'first' },
        ],
        hasOlder: false,
        usage: [[monday + HOUR, 0, 2000, 0, 0]],
      },
    },
    tzOffset: 0,
  })

  expect(value.rows.find(one => one.repo === 'alpha')?.weekNumbers).toEqual({
    steps: 2,
    worked: '1 h',
    waited: null,
    out: '2k',
  })
  // A week that holds nothing gives no such field.
  expect('weekNumbers' in (value.rows.find(one => one.repo === 'beta') ?? {})).toBe(false)
})

test('a row says that its session waits for its own run only while that report is fresh and says working', () => {
  const waiting = { state: 'working' as const, text: 'runs its tests', at: NOW - HOUR, isWaiting: true as const }
  const rowOf = (override: Record<string, unknown>) => build({ overrides: { alpha: override as never } }).rows[0]

  expect(rowOf(waiting)?.isWaiting).toBe(true)
  expect(rowOf(waiting)?.status).toEqual({ state: 'working', text: 'runs its tests' })
  expect('isWaiting' in (rowOf({ ...waiting, isWaiting: undefined }) ?? {})).toBe(false)
  // Past six hours the report is dropped, and the waiting with it.
  expect('isWaiting' in (rowOf({ ...waiting, at: NOW - STATUS_MAX_AGE_MS - 1 }) ?? {})).toBe(false)
  // A stored value that says waiting with another state is not believed.
  expect('isWaiting' in (rowOf({ ...waiting, state: 'idle' }) ?? {})).toBe(false)
  // It still counts as a working session: it holds its slot.
  expect(build({ overrides: { alpha: waiting } }).slots.working).toBe(1)
})

// What the badge of the first project is, for a board built from these parts.
const badgeFor = (part: Parameters<typeof build>[0] = {}) => build(part).rows[0]?.badge
const listOf = (state: 'running' | 'idle' | 'archived', at = NOW, extra: Record<string, unknown> = {}) => ({
  at,
  sessions: [{ project: 'alpha', title: 'alpha: work', state, lastActivityAt: at }],
  ...extra,
})

test('a pull request that is merely open no longer reads as "Working": the badge needs a session that works', () => {
  const open = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const repos = { alpha: repo({ prs: [open] }), beta: repo() }
  const board = build({ repos, changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true } } })

  // The line still says what the pull request needs; the badge says nobody is at it.
  expect(board.rows[0]?.status).toEqual({ state: 'working', text: '#7 is not ready yet: review, privacy' })
  expect(board.rows[0]?.badge).toBe('idle')
  expect(badgeFor({ repos, sessions: listOf('running') })).toBe('working')
  expect(badgeFor({ repos, overrides: { alpha: { state: 'working', text: 'reviews #7', at: NOW } } })).toBe('working')
})

test('the badge reads "your turn" for whatever waits for the user, however the project was reported', () => {
  const open = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const ready = {
    repos: { alpha: repo({ prs: [open] }), beta: repo() },
    changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true } },
    ready: { alpha: { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW } as const },
  }
  const working = { alpha: { state: 'working' as const, text: 'plans the next step', at: NOW } }
  const question = { id: 'd1', project: 'alpha', kind: 'plan' as const, question: 'Approve?', detail: null, options: ['Yes', 'No'], askedAt: NOW, answer: null, answeredAt: null }
  const steps = { id: 'c1', project: 'alpha', title: 'Check', steps: [], postedAt: NOW, closedAt: null }

  // A pull request that can be merged, also while a session works on something else.
  expect(badgeFor({ ...ready, overrides: working, sessions: listOf('running') })).toBe('you')
  // An open question, open hand work, a release that can be published, the orchestrator's word.
  expect(badgeFor({ decisions: [question], overrides: working })).toBe('you')
  expect(badgeFor({ checklists: [steps], overrides: working })).toBe('you')
  expect(badgeFor({ repos: { alpha: repo({ drafts: [{ tagName: 'v1.1.0', checks: 'SUCCESS' }] }), beta: repo() } })).toBe('you')
  expect(badgeFor({ overrides: { alpha: { state: 'you', text: 'sign in on the stick', at: NOW } } })).toBe('you')
  // Not: an answered question, a closed list, a draft whose checks did not pass, a pull request with conflicts.
  expect(badgeFor({ decisions: [{ ...question, answer: 'Yes', answeredAt: NOW }] })).toBe('idle')
  expect(badgeFor({ checklists: [{ ...steps, closedAt: NOW }] })).toBe('idle')
  // Nor a list whose step the orchestrator runs now, or one being fixed: as in "Needs you".
  const runStep = { kind: 'command' as const, text: 'Run it.', command: 'npm test', state: 'current' as const }
  expect(badgeFor({ checklists: [{ ...steps, steps: [runStep] }], running: ['c1:1'] })).toBe('idle')
  expect(badgeFor({ checklists: [{ ...steps, steps: [{ ...runStep, fixing: { text: 'Broken.', at: NOW } }] }] })).toBe('idle')
  expect(badgeFor({ checklists: [{ ...steps, steps: [runStep] }] })).toBe('you')
  expect(badgeFor({ repos: { alpha: repo({ drafts: [{ tagName: 'v1.1.0', checks: 'PENDING' }] }), beta: repo() } })).toBe('idle')
  expect(badgeFor({ ...ready, repos: { alpha: repo({ prs: [{ ...open, mergeable: false }] }), beta: repo() } })).toBe('error')
  // The other project is not touched by any of it: its plan is complete.
  expect(build({ decisions: [question] }).rows[1]?.badge).toBe('finished')
})

test('a pull request that only lacks checks GitHub never started is the user\'s turn on the badge too', () => {
  const open = pr({ number: 7, checks: 'FAILURE', headOid: 'abc123' })

  expect(
    badgeFor({
      repos: { alpha: repo({ prs: [open] }), beta: repo() },
      changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true } },
      ready: { alpha: { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW } },
      starts: { 'alpha#7': { pr: 7, headOid: 'abc123', hasStarted: false, at: NOW } },
    }),
  ).toBe('you')
})

test('a report of "working" that was never taken back loses to a newer session list, and the other way round', () => {
  const working = { alpha: { state: 'working' as const, text: 'builds phase 2', at: NOW - 10 * 60_000 } }

  // The list was read after the report and shows the session idle: it has ended its turn.
  expect(badgeFor({ overrides: working, sessions: listOf('idle', NOW - 60_000) })).toBe('idle')
  // The report is newer than the list: the session was started since.
  expect(badgeFor({ overrides: working, sessions: listOf('idle', NOW - 20 * 60_000) })).toBe('working')
  // "Idle" in a list read after the report ends that report's "working" for
  // good: also once the list is old, and also when it was taken back from
  // before a start of the dashboard. The badge does not flip back.
  const hours = { alpha: { ...working.alpha, at: NOW - 3 * HOUR } }
  expect(badgeFor({ overrides: hours, sessions: listOf('idle', NOW - 2 * HOUR) })).toBe('idle')
  expect(badgeFor({ overrides: working, sessions: listOf('idle', NOW - 60_000, { wasRestored: true }) })).toBe('idle')
  // "Running" in an old or restored list is not believed by itself; beside
  // an older report that says working, the report stands.
  expect(badgeFor({ sessions: listOf('running', NOW - 31 * 60_000) })).toBe('idle')
  expect(badgeFor({ sessions: listOf('running', NOW - 60_000, { wasRestored: true }) })).toBe('idle')
  expect(badgeFor({ overrides: hours, sessions: listOf('running', NOW - 2 * HOUR) })).toBe('working')
  // A fresh list that names no session for the project: nobody works on it.
  expect(build({ overrides: { beta: working.alpha }, sessions: listOf('running', NOW - 60_000) }).rows[1]?.badge).toBe('finished')
  // A report older than six hours is not a report any more.
  expect(badgeFor({ overrides: { alpha: { ...working.alpha, at: NOW - STATUS_MAX_AGE_MS - 1 } } })).toBe('idle')
})

test('a hold shows on the badge, a session that waits for its run too, and a problem only when nobody is at it', () => {
  const held = { all: null, projects: { alpha: { at: NOW, wasWorking: false } } }
  const waiting = { alpha: { state: 'working' as const, text: 'runs its tests', at: NOW - 60_000, isWaiting: true as const } }
  const failing = { alpha: repo({ prs: [pr({ number: 7, checks: 'FAILURE', headOid: 'abc123' })] }), beta: repo() }

  expect(badgeFor({ holds: held })).toBe('hold')
  expect(build({ holds: { all: NOW, projects: {} } }).rows.map(row => row.badge)).toEqual(['hold', 'hold'])
  // The app shows a waiting session as idle; the report knows that it waits.
  expect(badgeFor({ overrides: waiting, sessions: listOf('idle', NOW) })).toBe('waiting')
  expect(badgeFor({ repos: failing })).toBe('error')
  expect(badgeFor({ repos: failing, sessions: listOf('running') })).toBe('working')
  expect(badgeFor({ repos: { alpha: repo({ error: true, missed: 9 }), beta: repo() } })).toBe('idle')
})

test('a project whose open steps all wait for another project reads as blocked, unless something matters more', () => {
  const badgeOf = (part: Parameters<typeof build>[0] = {}, repo = 'gamma') =>
    build({ plan: QUEUE_PLAN, repos: QUEUE_REPOS, ...part }).rows.find(row => row.repo === repo)?.badge
  const running = { at: NOW, sessions: [{ project: 'gamma', title: 'gamma: work', state: 'running' as const, lastActivityAt: NOW }] }
  const question = { id: 'd1', project: 'gamma', kind: 'plan' as const, question: 'Approve?', detail: null, options: ['Yes', 'No'], askedAt: NOW, answer: null, answeredAt: null }

  expect(badgeOf()).toBe('blocked')
  // Projects that can go on, or have nothing left, are not.
  expect(badgeOf({}, 'alpha')).toBe('idle')
  expect(badgeOf({}, 'beta')).toBe('finished')
  expect(badgeOf({ sessions: running })).toBe('working')
  expect(badgeOf({ decisions: [question] })).toBe('you')
  expect(badgeOf({ holds: { all: null, projects: { gamma: { at: NOW, wasWorking: false } } } })).toBe('hold')
  // Put on hold on the card: the hold is what it shows, not the wait.
  expect(badgeOf({ priorities: { gamma: 'hold' } })).not.toBe('blocked')
})

test('a project whose plan is complete reads so, until a pull request, the user or a session has something to do there', () => {
  const finished = (part: Parameters<typeof build>[0] = {}) => build(part).rows.find(row => row.repo === 'beta')?.badge
  const running = { at: NOW, sessions: [{ project: 'beta', title: 'beta: work', state: 'running' as const, lastActivityAt: NOW }] }
  const question = { id: 'd1', project: 'beta', kind: 'plan' as const, question: 'Release?', detail: null, options: ['Yes', 'No'], askedAt: NOW, answer: null, answeredAt: null }
  const steps = { id: 'c1', project: 'beta', title: 'Check', steps: [], postedAt: NOW, closedAt: null }

  expect(finished()).toBe('finished')
  // A pull request left open: the plan is complete, but the project is not done with.
  expect(finished({ repos: { alpha: repo(), beta: repo({ prs: [pr({ number: 9, headRefName: 'fix/typo' })] }) } })).toBe('idle')
  expect(finished({ decisions: [question] })).toBe('you')
  expect(finished({ checklists: [steps] })).toBe('you')
  expect(finished({ sessions: running })).toBe('working')
  // A project with steps left is not finished.
  expect(build().rows.find(row => row.repo === 'alpha')?.badge).toBe('idle')
})

test('a project reported as blocked reads so with its own words, and holds no slot', () => {
  const blocked = { alpha: { state: 'blocked' as const, text: 'waits for standard 1.2.0', at: NOW - 60_000 } }
  const question = { id: 'd1', project: 'alpha', kind: 'plan' as const, question: 'Approve?', detail: null, options: ['Yes', 'No'], askedAt: NOW, answer: null, answeredAt: null }
  const board = build({ overrides: blocked })

  expect(board.rows[0]?.badge).toBe('blocked')
  expect(board.rows[0]?.status).toEqual({ state: 'blocked', text: 'waits for standard 1.2.0' })
  expect(board.slots.working).toBe(0)
  expect(board.waiting).toEqual([])
  // A session started since the report works on it; an open question is the user's turn.
  expect(badgeFor({ overrides: blocked, sessions: listOf('running', NOW) })).toBe('working')
  expect(badgeFor({ overrides: blocked, decisions: [question] })).toBe('you')
  // A reported idle is still idle.
  expect(badgeFor({ overrides: { alpha: { ...blocked.alpha, state: 'idle' } } })).toBe('idle')
})

test('a reported wait does not end because time passes, only by a newer word or by what matters more', () => {
  const waits = { state: 'blocked' as const, text: 'waits for the beta-tools release on 1 December', at: NOW - 7 * HOUR }
  const blocked = { alpha: waits }
  const question = { id: 'd1', project: 'alpha', kind: 'plan' as const, question: 'Approve?', detail: null, options: ['Yes', 'No'], askedAt: NOW, answer: null, answeredAt: null }
  const board = build({ overrides: blocked })

  // Past six hours, and days later, the card still says what it waits for.
  expect(board.rows[0]?.badge).toBe('blocked')
  expect(board.rows[0]?.status).toEqual({ state: 'blocked', text: 'waits for the beta-tools release on 1 December' })
  expect(board.rows[0]?.statusAt).toBe(NOW - 7 * HOUR)
  expect(badgeFor({ overrides: { alpha: { ...waits, at: NOW - 30 * 24 * HOUR } } })).toBe('blocked')
  // It holds no slot, and it is not the user's turn.
  expect(board.slots.working).toBe(0)
  expect(board.waiting).toEqual([])
  // What matters more still shows first: a question, a hold, a session started since.
  expect(badgeFor({ overrides: blocked, decisions: [question] })).toBe('you')
  expect(badgeFor({ overrides: blocked, holds: { all: null, projects: { alpha: { at: NOW, wasWorking: false } } } })).toBe('hold')
  expect(badgeFor({ overrides: blocked, sessions: listOf('running', NOW) })).toBe('working')
  // The other reported states still give way after six hours: "working" would
  // hold a slot nobody uses, and "you", "idle" and "error" fall back to what
  // GitHub and the plan show.
  for (const state of ['working', 'you', 'idle', 'error'] as const) {
    expect(build({ overrides: { alpha: { ...waits, state } } }).rows[0]?.statusAt).toBe(null)
  }
})

test('a report that says "ready to merge" is dropped once no pull request can be merged with one click', () => {
  const open = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const said = { alpha: { state: 'you' as const, text: 'ready to merge #7', at: NOW - HOUR } }
  const held = {
    overrides: said,
    changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true } },
    ready: { alpha: { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW - HOUR } as const },
  }
  const rowOf = (one: Partial<typeof open>) =>
    build({ repos: { alpha: repo({ prs: [{ ...open, ...one }] }), beta: repo() }, ...held }).rows[0]

  // While it is true, the report stands.
  expect(rowOf({})?.status).toEqual({ state: 'you', text: 'ready to merge #7' })
  expect(rowOf({})?.badge).toBe('you')
  // A new commit: nothing is reviewed at it. The card says so, and it is nobody's turn to merge.
  expect(rowOf({ headOid: 'new999' })?.status).toEqual({
    state: 'working',
    text: '#7 is not ready yet: review, changelog, privacy',
  })
  expect(rowOf({ headOid: 'new999' })?.badge).toBe('idle')
  expect(rowOf({ headOid: 'new999' })?.statusAt).toBeNull()
  // A conflict, or checks that turned red.
  expect(rowOf({ mergeable: false })?.status).toEqual({ state: 'error', text: '#7 needs a fix: conflicts' })
  expect(rowOf({ checks: 'FAILURE' })?.status).toEqual({ state: 'error', text: '#7 needs a fix: checks' })
  // A report with other words is kept as it is.
  const other = build({
    repos: { alpha: repo({ prs: [{ ...open, headOid: 'new999' }] }), beta: repo() },
    ...held,
    overrides: { alpha: { state: 'you' as const, text: '#7: all done except the review', at: NOW } },
  }).rows[0]
  expect(other?.status.text).toBe('#7: all done except the review')
})

test('an open pull request whose checks still run reads "Checks run" while the session is idle', () => {
  const running = { alpha: repo({ prs: [pr({ number: 7, checks: 'PENDING', headOid: 'abc123' })] }), beta: repo() }

  expect(badgeFor({ repos: running, sessions: listOf('idle', NOW) })).toBe('checks')
  expect(badgeFor({ repos: running })).toBe('checks')
  // A session at work is what the badge says; GitHub's checks do not hold a slot.
  expect(badgeFor({ repos: running, sessions: listOf('running') })).toBe('working')
  expect(build({ repos: running }).slots.working).toBe(0)
})

test('running checks give way to a pull request that is ready, and to a wait', () => {
  const ready = pr({ number: 7, checks: 'SUCCESS', headOid: 'abc123' })
  const running = pr({ number: 8, checks: 'PENDING', headOid: 'def456', headRefName: 'fix/y' })
  const repos = { alpha: repo({ prs: [ready, running] }), beta: repo() }
  const said = {
    changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true } },
    ready: { alpha: { pr: 7, headOid: 'abc123', review: 'clean', privacy: 'clean', at: NOW } as const },
  }
  const blocked = { alpha: { state: 'blocked' as const, text: 'waits for standard 1.2.0', at: NOW - 60_000 } }
  const pending = { alpha: repo({ prs: [pr({ number: 7, checks: 'PENDING', headOid: 'abc123' })] }), beta: repo() }

  expect(badgeFor({ repos, ...said })).toBe('you')
  expect(badgeFor({ repos: pending, overrides: blocked })).toBe('blocked')
})

test('checks GitHub never started do not read as running', () => {
  const unstarted = { alpha: repo({ prs: [pr({ number: 7, checks: 'FAILURE', headOid: 'abc123' })] }), beta: repo() }

  expect(
    badgeFor({
      repos: unstarted,
      starts: { 'alpha#7': { pr: 7, headOid: 'abc123', hasStarted: false, at: NOW } },
      sessions: listOf('idle', NOW),
    }),
  ).toBe('idle')
})

// --- phase 8, part E: how the last alert went --------------------------------

test('how the last alert went reaches the board, and is absent on a board built without it', () => {
  const alert = { at: 5, title: 'Your steps', way: 'push' as const, push: null }

  expect(build({ alert }).alert).toEqual(alert)
  expect(build({ alert: null }).alert).toBeNull()
  expect('alert' in build()).toBe(false)
})

test('a step may be marked as the final check with verify: true or false, and nothing else', () => {
  const withVerify = (verify: unknown) =>
    JSON.stringify({ owner: 'o', clones: 'c', projects: [{ repo: 'a', steps: [{ name: 'Final check', verify }] }] })

  expect(parsePlan(withVerify(true))).toEqual({
    owner: 'o',
    clones: 'c',
    projects: [{ repo: 'a', steps: [{ name: 'Final check', verify: true }] }],
  })
  expect('error' in parsePlan(withVerify(false))).toBe(false)
  for (const bad of ['yes', 1, null, [true], {}]) {
    expect('error' in parsePlan(withVerify(bad))).toBe(true)
  }
})

test("a plan's final check: left alone it reads as complete, done it reads as verified", () => {
  const plan = (check: Partial<Plan['projects'][number]['steps'][number]>, first = { done: true }): Plan => ({
    owner: 'o',
    clones: 'C:/clones',
    projects: [
      { repo: 'alpha', steps: [{ name: 'Phase 1', branch: 'phase/1-' }] },
      {
        repo: 'beta',
        steps: [
          { name: 'Phase 1', branch: 'phase/1-', ...first },
          { name: 'Final check', branch: 'chore/final-check', verify: true, ...check },
        ],
      },
    ],
  })
  const beta = (value: Plan, part: Parameters<typeof build>[0] = {}) =>
    build({ plan: value, ...part }).rows.find(row => row.repo === 'beta')

  // Only the final check left: complete, last in the order, nothing left.
  expect(beta(plan({}))).toMatchObject({
    badge: 'finished',
    group: 'finished',
    left: 0,
    status: { state: 'idle', text: 'final check left' },
  })
  expect('isVerified' in (beta(plan({})) ?? {})).toBe(false)
  // Its pull request merged: verified. The track still shows it as a step.
  const merged = repo({ prs: [pr({ number: 5, state: 'MERGED', headRefName: 'chore/final-check', mergedAt: '2026-11-10T00:00:00Z' })] })
  const verified = beta(plan({}), { repos: { alpha: repo(), beta: merged } })
  expect(verified).toMatchObject({ badge: 'verified', group: 'finished', left: 0, isVerified: true, merged: 2, total: 2 })
  expect(verified?.steps.map(step => [step.name, step.state])).toEqual([
    ['Phase 1', 'done'],
    ['Final check', 'done'],
  ])
  expect(beta(plan({ done: true }))?.badge).toBe('verified')
  expect(beta(plan({ done: true }))?.status).toEqual({ state: 'idle', text: 'plan verified' })
  // A pull request of the final check still open: the user's turn, not done.
  const open = repo({ prs: [pr({ number: 6, headRefName: 'chore/final-check' })] })
  expect(beta(plan({}), { repos: { alpha: repo(), beta: open } })?.badge).not.toBe('verified')
  // The final check done but another step open: neither complete nor verified.
  const early = beta(plan({ done: true }, { done: false }))
  expect(early).toMatchObject({ badge: 'idle', group: 'auto', left: 1 })
  expect('isVerified' in (early ?? {})).toBe(false)
  // A plan without a final check reads as before.
  expect(build().rows.find(row => row.repo === 'beta')?.badge).toBe('finished')
})

const FAILED = repo({ error: true, visibility: 'UNKNOWN' })
// The repos after the given number of reads that failed for alpha alone.
const afterMisses = (start: Record<string, RepoData>, count: number): Record<string, RepoData> =>
  Array.from({ length: count }).reduce<Record<string, RepoData>>(
    held => mergeRepos(held, { alpha: FAILED, beta: repo() }, {}),
    start,
  )

test('missed reads are counted per repo, and one good read ends the count', () => {
  const good = repo({ prs: [pr({ number: 9, state: 'MERGED' })] })
  const held = afterMisses({ alpha: good, beta: repo() }, 2)

  expect(held.alpha).toMatchObject({ error: true, missed: 2, prs: good.prs })
  // A partial answer: beta was read.
  expect(held.beta).toEqual(repo())
  const back = mergeRepos(held, { alpha: good, beta: repo() }, {})
  expect(back.alpha).toEqual(good)
  expect(afterMisses(back, 1).alpha?.missed).toBe(1)
  // Never read, then read.
  const never = afterMisses({}, 2)
  expect(never.alpha).toMatchObject({ missed: 2, neverRead: true })
  expect(mergeRepos(never, { alpha: good, beta: repo() }, {}).alpha).toEqual(good)
})

test('one or two missed reads leave a card as it was, the third says GitHub did not answer and is no problem', () => {
  const start = {
    alpha: repo({ prs: [pr({ number: 9, state: 'MERGED', headRefName: 'phase/1-x' })], visibility: 'PUBLIC' }),
    beta: repo(),
  }
  const [good] = build({ repos: start }).rows
  for (const count of [1, 2]) {
    const { missed, ...rest } = build({ repos: afterMisses(start, count) }).rows[0] ?? {}
    expect(missed).toBe(count)
    expect(rest).toEqual({ ...good })
  }
  const board = build({ repos: afterMisses(start, 3) })
  expect(board.rows[0]).toEqual({
    ...good,
    missed: 3,
    status: { state: 'idle', text: 'GitHub did not answer' },
  })
  expect(board.rows[0]?.badge).toBe('idle')
  expect([board.merged, board.total]).toEqual([2, 3])
  expect(board.waiting).toEqual([])
  // The card of a project that is complete stays with its badge.
  const done = { alpha: repo(), beta: repo() }
  const missing = mergeRepos(
    mergeRepos(mergeRepos(done, { beta: FAILED }, {}), { beta: FAILED }, {}),
    { beta: FAILED },
    {},
  )
  expect(build({ repos: { ...done, ...missing } }).rows[1]).toMatchObject({
    badge: 'finished',
    status: { state: 'idle', text: 'GitHub did not answer' },
  })
  // What the orchestrator reported is said first, as ever.
  const overrides = { alpha: { state: 'working' as const, text: 'builds phase 2', at: NOW } }
  expect(build({ repos: afterMisses(start, 3), overrides }).rows[0]?.status.text).toBe('builds phase 2')
})

test('missed reads keep the pull request, the draft and a ready report on the card, up to the third', () => {
  const start = {
    alpha: repo({
      prs: [pr({ number: 7, checks: 'SUCCESS', mergeable: true, author: 'dependabot' })],
      drafts: [{ tagName: 'v1.1.0', checks: 'SUCCESS' }],
    }),
    beta: repo(),
  }
  const ready = {
    changelogs: { alpha: { pr: 7, headOid: 'abc123', has: true } },
    ready: { alpha: { pr: 7, headOid: 'abc123', review: 'clean' as const, privacy: 'clean' as const, at: NOW } },
    overrides: { alpha: { state: 'you' as const, text: '#7 is ready to merge', at: NOW } },
  }
  const [good] = build({ repos: start, ...ready }).rows
  expect(good).toMatchObject({ badge: 'you', pr: { number: 7 }, draft: { tagName: 'v1.1.0' }, status: { text: '#7 is ready to merge' } })
  expect(build({ repos: afterMisses(start, 2), ...ready }).rows[0]).toEqual({ ...good, missed: 2 })
  // Its words promise a click that would be refused now; the badge still
  // knows that something waits.
  const silent = build({ repos: afterMisses(start, 3), ...ready }).rows[0]
  expect(silent).toMatchObject({ badge: 'you', pr: { number: 7 }, status: { state: 'idle', text: 'GitHub did not answer' } })
  // For what acts on GitHub they are not known while the last read failed.
  const missed = afterMisses(start, 1).alpha ?? repo()
  expect(openPrs('alpha', missed, [])).toEqual([])
  expect(shownDraft('alpha', missed, [])).toBeNull()
})

test('a pull request that really needs a fix stays a problem while GitHub does not answer', () => {
  const start = { alpha: repo({ prs: [pr({ number: 7, checks: 'FAILURE' })] }), beta: repo() }

  expect(build({ repos: start }).rows[0]?.badge).toBe('error')
  const silent = build({ repos: afterMisses(start, 4) }).rows[0]
  expect(silent?.badge).toBe('error')
  // The card says why it reads as one.
  expect(silent?.status).toEqual({ state: 'idle', text: 'GitHub did not answer · #7 needs a fix: checks' })
})

test('a project that was read does not claim to wait for one that was not', () => {
  const plan: Plan = {
    ...PLAN,
    projects: [
      { repo: 'alpha', steps: [{ name: 'Phase 1', branch: 'phase/1-', waitsFor: { repo: 'beta', step: 'Core' } }] },
      { repo: 'beta', steps: [{ name: 'Core', branch: 'phase/1-' }] },
    ],
  }
  const row = (repos: Record<string, RepoData>) => build({ plan, repos }).rows.find(one => one.repo === 'alpha')

  // Whether beta's step is merged is not known: not free to start, and no wait either.
  expect(row({ alpha: repo() })).toMatchObject({
    badge: 'idle',
    group: 'waiting',
    waitsOn: 'beta: Core',
    isWaitUnsure: true,
    steps: [{ waits: 'beta: Core', isWaitUnsure: true }],
  })
  const certain = row({ alpha: repo(), beta: repo() })
  expect(certain).toMatchObject({ badge: 'blocked', waitsOn: 'beta: Core' })
  expect('isWaitUnsure' in (certain ?? {})).toBe(false)
  expect('isWaitUnsure' in (certain?.steps[0] ?? {})).toBe(false)
  // With several waits, one that is certain blocks its step whatever the others are,
  // and the project is blocked when its next open step is.
  const both = (steps: Plan['projects'][number]['steps']) => ({
    ...plan,
    projects: [{ repo: 'alpha', steps }, ...plan.projects.slice(1), { repo: 'gamma', steps: [{ name: 'G1', branch: 'x/' }] }],
  })
  const beta = { repo: 'beta', step: 'Core' }
  const gamma = { repo: 'gamma', step: 'G1' }
  const read = { alpha: repo(), gamma: repo() }
  const first = (steps: Plan['projects'][number]['steps']) =>
    build({ plan: both(steps), repos: read }).rows.find(one => one.repo === 'alpha')
  for (const waitsFor of [[beta, gamma], [gamma, beta]]) {
    expect(first([{ name: 'P1', branch: 'phase/1-', waitsFor }])).toMatchObject({ badge: 'blocked', waitsOn: 'gamma: G1' })
  }
  // The next step waits for certain, so the project waits, whatever a later step may wait for.
  const later = first([
    { name: 'P1', branch: 'phase/1-', waitsFor: gamma },
    { name: 'P2', branch: 'phase/2-', waitsFor: beta },
  ])
  expect(later).toMatchObject({
    badge: 'blocked',
    waitsOn: 'gamma: G1',
    steps: [{ waits: 'gamma: G1' }, { waits: 'beta: Core', isWaitUnsure: true }],
  })
  expect('isWaitUnsure' in (later ?? {})).toBe(false)
  // A next step that may wait leaves the project Idle, though a later one waits for certain.
  expect(
    first([
      { name: 'P1', branch: 'phase/1-', waitsFor: beta },
      { name: 'P2', branch: 'phase/2-', waitsFor: gamma },
    ]),
  ).toMatchObject({
    badge: 'idle',
    waitsOn: 'beta: Core',
    isWaitUnsure: true,
    steps: [{ waits: 'beta: Core', isWaitUnsure: true }, { waits: 'gamma: G1' }],
  })
  // Read once, what beta last said holds through missed reads.
  expect(row({ alpha: repo(), beta: repo({ error: true, missed: 5 }) })).toMatchObject({
    badge: 'blocked',
    waitsOn: 'beta: Core',
  })
})

test('a second pull request that is ready does not cover that GitHub did not answer', () => {
  const start = {
    alpha: repo({
      prs: [pr({ number: 7, checks: 'PENDING' }), pr({ number: 8, checks: 'SUCCESS', headOid: 'def456' })],
    }),
    beta: repo(),
  }
  const held = {
    changelogs: { 'alpha#8': { pr: 8, headOid: 'def456', has: true } },
    ready: { 'alpha#8': { pr: 8, headOid: 'def456', review: 'clean' as const, privacy: 'clean' as const, at: NOW } },
  }

  expect(build({ repos: start, ...held }).rows[0]?.status.text).toBe('#8 is ready to merge')
  expect(build({ repos: afterMisses(start, 3), ...held }).rows[0]?.status.text).toBe('GitHub did not answer')
})

test('a project GitHub has told nothing about shows no steps, no counts, no wait and no plan state', () => {
  const plan: Plan = {
    ...PLAN,
    projects: [
      { repo: 'alpha', steps: [{ name: 'Phase 1', branch: 'phase/1-', waitsFor: { repo: 'beta', step: 'Core' } }] },
      { repo: 'beta', steps: [{ name: 'Core', branch: 'phase/1-' }] },
      { repo: 'gamma', steps: [{ name: 'Old', done: true }] },
    ],
  }
  const first = build({ plan, repos: {} })
  expect(first.rows.map(one => [one.repo, one.status.text, one.badge, one.neverRead])).toEqual(
    expect.arrayContaining([
      ['alpha', 'not read yet', 'unread', true],
      ['beta', 'not read yet', 'unread', true],
      ['gamma', 'not read yet', 'unread', true],
    ]),
  )
  for (const row of first.rows) {
    expect(row).toMatchObject({ steps: [], merged: 0, total: 0, left: 0, waitsOn: null, group: 'auto' })
  }
  expect([first.merged, first.total]).toEqual([0, 0])
  // Three reads without an answer: still no problem, and still no counts.
  const never = mergeRepos(
    mergeRepos(mergeRepos({}, { alpha: FAILED }, {}), { alpha: FAILED }, {}),
    { alpha: FAILED },
    {},
  )
  expect(build({ repos: { ...never, beta: repo() } }).rows.find(one => one.repo === 'alpha')).toMatchObject({
    status: { state: 'idle', text: 'GitHub did not answer' },
    badge: 'unread',
    total: 0,
  })
  // Only what was read counts in the sums.
  const partly = build({ repos: { beta: repo() } })
  expect([partly.merged, partly.total]).toEqual([1, 1])
  // A hold and an order the user set stay.
  const set = build({ plan, repos: {}, priorities: { alpha: 'hold', beta: 'first' } }).rows
  expect(set.find(one => one.repo === 'alpha')?.group).toBe('hold')
  expect(set.find(one => one.repo === 'beta')?.group).toBe('first')
})

test('hand work that only waits for another list makes the badge "Waits", not "your turn"', () => {
  const step = { kind: 'do' as const, text: 'x', state: 'current' as const }
  const waiting = { id: 'c2', project: 'alpha', title: 'Folders', steps: [step], postedAt: NOW, closedAt: null, after: 'c1' }
  const workable = { ...waiting, id: 'c1', project: 'beta', after: undefined }

  expect(badgeFor({ checklists: [waiting, workable] })).toBe('blocked')
  expect(build({ checklists: [waiting, workable] }).rows[1]?.badge).toBe('you')
  // With a list it can work as well, it is the user's turn after all.
  expect(badgeFor({ checklists: [waiting, { ...workable, project: 'alpha' }] })).toBe('you')
  // The board keeps every open list and how the last ones ended, for the page.
  const board = build({ checklists: [waiting, workable], listEnds: [{ id: 'c0', project: 'beta', title: 'Old', how: 'closed', at: NOW }] })
  expect(board.checklists?.map(one => one.id)).toEqual(['c2', 'c1'])
  expect(board.listEnds?.map(one => one.id)).toEqual(['c0'])
})

test('a project whose next step waits for another project reads Waits, also with later steps left, until that step is merged', () => {
  const plan: Plan = {
    ...PLAN,
    projects: [
      { repo: 'alpha', steps: [{ name: 'Release 2.0', branch: 'chore/release-' }] },
      {
        repo: 'gamma',
        steps: [
          { name: 'Phase 1', done: true },
          { name: 'Phase 2', branch: 'phase/2-', waitsFor: { repo: 'alpha', step: 'Release 2.0' } },
          { name: 'Phase 3', branch: 'phase/3-' },
        ],
      },
    ],
  }
  const repos = { alpha: repo(), gamma: repo() }
  const gamma = (part: Parameters<typeof build>[0] = {}) =>
    build({ plan, repos, ...part }).rows.find(row => row.repo === 'gamma')
  const released = repo({ prs: [pr({ number: 4, state: 'MERGED', headRefName: 'chore/release-2.0', mergedAt: '2026-11-12T08:00:00Z' })] })

  expect(gamma()).toMatchObject({
    badge: 'blocked',
    group: 'waiting',
    left: 2,
    workable: 1,
    waitsOn: 'alpha: Release 2.0',
    isNextWaiting: true,
  })
  // It goes after the project it waits for.
  expect(build({ plan, repos }).rows.map(row => row.repo)).toEqual(['alpha', 'gamma'])
  // Merged: the next read takes the wait away.
  const free = gamma({ repos: { alpha: released, gamma: repo() } })
  expect(free).toMatchObject({ badge: 'idle', group: 'auto', left: 2, workable: 2, waitsOn: null })
  expect('isNextWaiting' in (free ?? {})).toBe(false)
  // What matters more still shows first.
  const question = { id: 'd1', project: 'gamma', kind: 'plan' as const, question: 'Approve?', detail: null, options: ['Yes', 'No'], askedAt: NOW, answer: null, answeredAt: null }
  const running = { at: NOW, sessions: [{ project: 'gamma', title: 'gamma: work', state: 'running' as const, lastActivityAt: NOW }] }
  expect(gamma({ decisions: [question] })?.badge).toBe('you')
  expect(gamma({ holds: { all: null, projects: { gamma: { at: NOW, wasWorking: false } } } })?.badge).toBe('hold')
  expect(gamma({ sessions: running })?.badge).toBe('working')
  expect(gamma({ overrides: { gamma: { state: 'working', text: 'builds Phase 3', at: NOW - 60_000 } } })?.badge).toBe('working')
  // A report of a wait keeps its own words; the badge is Waits either way.
  const reported = gamma({ overrides: { gamma: { state: 'blocked', text: 'waits for the stick check', at: NOW - 60_000 } } })
  expect(reported).toMatchObject({ badge: 'blocked', status: { state: 'blocked', text: 'waits for the stick check' } })
  // Put on hold on its card, the hold is what it shows, not the wait.
  expect(gamma({ priorities: { gamma: 'hold' } })?.badge).not.toBe('blocked')
})

test('a row counts every open step as left, and keeps those that can be worked apart', () => {
  const plan: Plan = {
    ...PLAN,
    projects: [
      { repo: 'alpha', steps: [{ name: 'Release 2.0', branch: 'chore/release-' }] },
      {
        repo: 'some',
        steps: [
          { name: 'Phase 1', branch: 'phase/1-' },
          { name: 'Phase 2', branch: 'phase/2-', waitsFor: { repo: 'alpha', step: 'Release 2.0' } },
        ],
      },
      {
        repo: 'all',
        steps: [
          { name: 'Phase 1', done: true },
          { name: 'Phase 2', branch: 'phase/2-', waitsFor: { repo: 'alpha', step: 'Release 2.0' } },
          { name: 'Final check', branch: 'chore/final-', verify: true },
        ],
      },
    ],
  }
  const rows = build({ plan, repos: { alpha: repo(), some: repo(), all: repo() } }).rows

  expect(rows.find(row => row.repo === 'some')).toMatchObject({ badge: 'idle', group: 'auto', left: 2, workable: 1 })
  // Every open step waits: it still has a step left, and reads Waits.
  expect(rows.find(row => row.repo === 'all')).toMatchObject({
    badge: 'blocked',
    group: 'waiting',
    left: 1,
    workable: 0,
    waitsOn: 'alpha: Release 2.0',
  })
})

test('a project with an open pull request, or one that waits for a project not read yet, is not Waits by its next step', () => {
  const plan: Plan = {
    ...PLAN,
    projects: [
      { repo: 'alpha', steps: [{ name: 'Release 2.0', branch: 'chore/release-' }] },
      {
        repo: 'gamma',
        steps: [
          { name: 'Phase 2', branch: 'phase/2-', waitsFor: { repo: 'alpha', step: 'Release 2.0' } },
          { name: 'Phase 3', branch: 'phase/3-' },
        ],
      },
    ],
  }
  const gamma = (repos: Record<string, RepoData>) => build({ plan, repos }).rows.find(row => row.repo === 'gamma')

  // Its pull request decides what the badge says.
  const withPr = gamma({ alpha: repo(), gamma: repo({ prs: [pr({ number: 5, headRefName: 'phase/3-x', checks: 'SUCCESS' })] }) })
  expect(withPr).toMatchObject({ group: 'auto', left: 2, workable: 1 })
  expect(withPr?.badge).not.toBe('blocked')
  expect('isNextWaiting' in (withPr ?? {})).toBe(false)
  const checking = gamma({ alpha: repo(), gamma: repo({ prs: [pr({ number: 5, headRefName: 'phase/3-x', checks: 'PENDING' })] }) })
  expect(checking?.badge).not.toBe('blocked')
  // Nothing certain is known: it may wait, and stays Idle.
  const unsure = gamma({ gamma: repo() })
  expect(unsure).toMatchObject({ badge: 'idle', waitsOn: 'alpha: Release 2.0', isWaitUnsure: true })
  expect('isNextWaiting' in (unsure ?? {})).toBe(false)
})

test("a version bump by Dependabot does not keep a project's next step from deciding", () => {
  const plan: Plan = {
    ...PLAN,
    projects: [
      { repo: 'alpha', steps: [{ name: 'Release 2.0', branch: 'chore/release-' }] },
      {
        repo: 'gamma',
        steps: [
          { name: 'Phase 2', branch: 'phase/2-', waitsFor: { repo: 'alpha', step: 'Release 2.0' } },
          { name: 'Phase 3', branch: 'phase/3-' },
        ],
      },
    ],
  }
  const bump = pr({ number: 6, headRefName: 'dependabot/npm/left-pad-2.0.0', author: 'app/dependabot', checks: 'PENDING' })
  const gamma = build({ plan, repos: { alpha: repo(), gamma: repo({ prs: [bump] }) } }).rows.find(row => row.repo === 'gamma')

  expect(gamma).toMatchObject({ badge: 'blocked', group: 'waiting', isNextWaiting: true })
})
