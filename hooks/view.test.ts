import { expect, test } from 'claude-code/testing'

import type { AlertState, Dashboard, Ready, Row } from '../types'
import { age, alertWords, boardView, fitBoard, isStale, needsOf, queueText, resetWords, usageName } from './view'
import type { Card } from './view'

const NOW = Date.parse('2026-11-12T12:00:00Z')

const row = (part: Partial<Row> = {}): Row => ({
  repo: 'shared-config',
  visibility: 'PRIVATE',
  release: null,
  releaseAt: null,
  note: null,
  steps: [
    { name: 'Phase 1: hooks', state: 'active', pr: 1 },
    { name: 'Phase 2: release', state: 'planned', pr: null },
    { name: 'Phase 0: setup', state: 'done', pr: null },
    { name: 'Seal feature', state: 'planned', pr: null },
  ],
  merged: 1,
  total: 4,
  status: { state: 'you', text: 'review #1, CI green' },
  statusAt: null,
  activity: [],
  pr: null,
  mergeError: null,
  priority: 'auto',
  group: 'auto',
  left: 3,
  // A row that sets only `left` has no step that waits.
  workable: part.left ?? 3,
  waitsOn: null,
  ready: null,
  summary: null,
  history: [],
  hasOlder: false,
  unread: 0,
  seenAt: null,
  look: null,
  findings: [],
  ...part,
})

const board = (part: Partial<Dashboard> = {}): Dashboard => ({
  rows: [row()],
  merged: 1,
  total: 4,
  waiting: ['shared-config'],
  since: [],
  notes: [],
  decisions: [],
  drift: [],
  failed: [],
  warnings: [],
  pc: { freeGb: 2.1, totalGb: 15.9, cpu: 60 },
  pcAt: NOW - 5000,
  githubAt: NOW - 40_000,
  usage: [],
  slots: {
    cap: 6,
    working: 5,
    free: 1,
    mayStart: true,
    reason: null,
    isLoadKnown: true,
    isMemoryLow: false,
  },
  error: null,
  ...part,
})

// A card as the page before the window's views read it.
const withoutViews = (card: Card | undefined) => {
  if (card === undefined) return undefined
  const detail: Partial<Card['detail']> = { ...card.detail }
  delete detail.views

  return { ...card, detail }
}

const tile = (value: Dashboard, label: string) =>
  boardView(value, NOW).tiles.find(one => one.label === label)

test('an age reads as now, seconds, minutes, hours or days', () => {
  const hour = 60 * 60 * 1000

  expect(age(null, NOW)).toBe('never')
  expect(age(NOW, NOW)).toBe('now')
  expect(age(NOW - 40_000, NOW)).toBe('40 s ago')
  expect(age(NOW - 180_000, NOW)).toBe('3 min ago')
  expect(age(NOW - 2 * hour, NOW)).toBe('2 h ago')
  expect(age(NOW - 47 * hour, NOW)).toBe('47 h ago')
  // Three weeks read as days, not as 504 hours.
  expect(age(NOW - 48 * hour, NOW)).toBe('2 d ago')
  expect(age(NOW - 21 * 24 * hour, NOW)).toBe('21 d ago')
})

test('a value is stale once it is older than three of its refresh intervals', () => {
  expect(isStale(NOW - 181_000, NOW, 60_000)).toBe(true)
  expect(isStale(NOW - 179_000, NOW, 60_000)).toBe(false)
  expect(isStale(null, NOW, 60_000)).toBe(true)
})

test('before the first data arrives the view is loading and has nothing else', () => {
  expect(boardView(null, NOW)).toEqual({
    isLoading: true,
    error: null,
    needs: [],
    held: [],
    decisions: [],
    tiles: [],
    footer: { text: '', tone: 'dim' },
    alerts: { text: '', tone: 'dim' },
    cards: [],
    sections: [],
    steps: [],
    queued: [],
    restart: null,
    proposals: [],
    ideas: [],
    holdAll: { isOn: false, text: null, age: null },
  })
})

test('a drafted release gets a Publish button only when the checks of its tag passed', () => {
  const draftOn = (draft: Row['draft']) =>
    boardView(board({ rows: [row({ repo: 'alpha', ...(draft === undefined ? {} : { draft }) })] }), NOW).cards[0]?.draft

  expect(draftOn({ tagName: 'v1.2.0', checks: 'SUCCESS' })).toEqual({
    repo: 'alpha',
    tag: 'v1.2.0',
    label: 'Publish v1.2.0',
    canPublish: true,
    note: null,
    confirm:
      'Publish the drafted release v1.2.0 of alpha on GitHub? Everyone who can see the repo then sees it, and it cannot be taken back from here.',
  })
  expect(draftOn({ tagName: 'v1.2.0', checks: 'FAILURE' })).toMatchObject({
    canPublish: false,
    note: 'Release v1.2.0 is drafted, but its checks failed.',
  })
  expect(draftOn({ tagName: 'v1.2.0', checks: 'PENDING' })).toMatchObject({
    canPublish: false,
    note: 'Release v1.2.0 is drafted; its checks are still running.',
  })
  expect(draftOn({ tagName: 'v1.2.0', checks: null })).toMatchObject({
    canPublish: false,
    note: 'Release v1.2.0 is drafted; its checks are not known, so it cannot be published from here.',
  })
  // Without a draft the card has no such field at all.
  expect(draftOn(undefined)).toBe(undefined)
})

test('a drafted release whose checks GitHub never started says so; the Publish button stays away', () => {
  const draftOn = (draft: NonNullable<Row['draft']>) =>
    boardView(board({ rows: [row({ repo: 'alpha', draft })] }), NOW).cards[0]?.draft

  for (const checks of ['FAILURE', 'ERROR'] as const) {
    expect(draftOn({ tagName: 'v1.2.0', checks, oid: 'abc123', hasStarted: false })).toMatchObject({
      canPublish: false,
      note: 'Release v1.2.0 is drafted, but GitHub started no checks for it.',
    })
  }
  // A job that ran, or an answer not known yet: the checks failed, as GitHub says.
  expect(draftOn({ tagName: 'v1.2.0', checks: 'FAILURE', oid: 'abc123', hasStarted: true })?.note).toBe(
    'Release v1.2.0 is drafted, but its checks failed.',
  )
  expect(draftOn({ tagName: 'v1.2.0', checks: 'FAILURE', oid: 'abc123' })?.note).toBe(
    'Release v1.2.0 is drafted, but its checks failed.',
  )
  // The answer says nothing about checks that passed: the button is offered as always.
  expect(draftOn({ tagName: 'v1.2.0', checks: 'SUCCESS', oid: 'abc123', hasStarted: false })).toMatchObject({
    canPublish: true,
    note: null,
  })
})

test('a Publish click that did nothing says why on the card, with or without a draft', () => {
  const cardOn = (part: Partial<Row>) => boardView(board({ rows: [row({ repo: 'alpha', ...part })] }), NOW).cards[0]

  expect(cardOn({ publishError: 'gh ended with code 1' })?.publishNote).toBe('Publish failed: gh ended with code 1')
  expect(
    cardOn({ draft: { tagName: 'v1.2.0', checks: 'SUCCESS' }, publishError: 'HTTP 422' }),
  ).toMatchObject({ draft: { canPublish: true }, publishNote: 'Publish failed: HTTP 422' })
  expect('publishNote' in (cardOn({}) ?? {})).toBe(false)
})

test('the queue says how the last alert went, so the orchestrator knows whether alerts arrive', () => {
  const min = 60_000
  const state = (part: Partial<AlertState>): AlertState => ({
    at: NOW - 3 * min,
    title: 'Decision needed',
    way: 'push',
    push: null,
    ...part,
  })

  expect(alertWords(state({}), NOW)).toBe(
    'Alerts: the last one ("Decision needed", 3 min ago) went out as a push, confirmed by the app.',
  )
  expect(alertWords(state({ answer: 'Notification sent.' }), NOW)).toBe(
    'Alerts: the last one ("Decision needed", 3 min ago) went out as a push, confirmed by the app. The app answered: "Notification sent."',
  )
  expect(alertWords(state({ way: 'none', push: 'the app refused it' }), NOW)).toBe(
    'Alerts: the last one ("Decision needed", 3 min ago) was not sent: no push (the app refused it).',
  )
  // Skipped on purpose while the user is at the app: said plainly, as no fault.
  expect(alertWords(state({ way: 'present', push: 'you were at the app' }), NOW)).toBe(
    'Alerts: the last one ("Decision needed", 3 min ago) was not pushed: you were at the app.',
  )
  expect(alertWords(state({ way: 'none', push: null }), NOW)).toBe(
    'Alerts: the last one ("Decision needed", 3 min ago) was not sent: no push (not said why).',
  )
  // An answer kept from before the cut is still shown on one line of 100.
  const long = alertWords(state({ way: 'none', push: 'the app did not confirm it', answer: `a\nb ${'y'.repeat(300)}` }), NOW)
  expect(long.endsWith(`The app answered: "a b ${'y'.repeat(95)}…"`)).toBe(true)

  // It stands before the wake-up line, and not at all before the first alert.
  const lines = queueText(board(), NOW, false, state({})).split('\n')
  expect(lines.at(-2)?.startsWith('Alerts: the last one')).toBe(true)
  expect(lines.at(-1)).toBe('Wake-ups: on.')
  expect(queueText(board(), NOW, false).includes('Alerts')).toBe(false)
  expect(queueText(board(), NOW, false, null).includes('Alerts')).toBe(false)
})

test("a card says what its project's session is doing as the app showed it, with the age of that reading", () => {
  const min = 60_000
  const sessionOn = (sessions: NonNullable<Dashboard['sessions']>['sessions'], readAgo = 3 * min) =>
    boardView(
      board({ rows: [row({ repo: 'alpha' })], sessions: { at: NOW - readAgo, sessions } }),
      NOW,
    ).cards[0]?.session
  const idle = { project: 'alpha', title: 'alpha: phase 2', state: 'idle' as const, lastActivityAt: NOW - 14 * min }

  expect(sessionOn([{ ...idle, state: 'running' }])).toBe('Session running · read 3 min ago')
  expect(sessionOn([idle])).toBe('Session idle, last active 14 min ago · read 3 min ago')
  expect(sessionOn([{ ...idle, lastActivityAt: null }])).toBe('Session idle · read 3 min ago')
  expect(sessionOn([{ ...idle, state: 'archived' }])).toBe('Session archived · read 3 min ago')
  // Several: the one that works, or else the one active last, and how many more.
  expect(
    sessionOn([idle, { ...idle, title: 'alpha: side', lastActivityAt: NOW - 2 * min }, { ...idle, state: 'archived' }]),
  ).toBe('Session idle, last active 2 min ago (+2 more) · read 3 min ago')
  // The list was handed in, and none in it is this project's.
  expect(sessionOn([{ ...idle, project: 'beta' }])).toBe('No open session · read 3 min ago')
  // Half an hour without a new reading: it may no longer be true.
  expect(sessionOn([idle], 45 * min)).toBe(
    'Session idle, last active 14 min ago · read 45 min ago, may have changed',
  )
  expect(sessionOn([idle], 30 * min)).toBe('Session idle, last active 14 min ago · read 30 min ago')
  // Nothing was ever handed in: the card has no such field at all.
  expect('session' in (boardView(board(), NOW).cards[0] ?? {})).toBe(false)
})

test('sessions that belong to no project stand in a list of their own, with the age of the reading', () => {
  const min = 60_000
  const sectionsOf = (sessions: NonNullable<Dashboard['sessions']>['sessions'], readAgo = 3 * min) =>
    boardView(
      board({ rows: [row({ repo: 'alpha' })], sessions: { at: NOW - readAgo, sessions } }),
      NOW,
    ).sections
  const mine = { project: 'alpha', title: 'alpha: phase 2', state: 'idle' as const, lastActivityAt: null }
  const strays = [
    mine,
    { project: null, title: 'Setup and security', state: 'idle' as const, lastActivityAt: NOW - 120 * min },
    { project: 'gone', title: 'gone: cleanup', state: 'running' as const, lastActivityAt: NOW },
  ]

  expect(sectionsOf(strays)).toEqual([
    {
      title: 'Sessions without a project · read 3 min ago',
      tone: 'plain',
      items: ['gone: cleanup: running', 'Setup and security: idle, last active 2 h ago'],
    },
  ])
  expect(sectionsOf(strays, 45 * min)[0]?.title).toBe(
    'Sessions without a project · read 45 min ago, may have changed',
  )
  // Every session has its project: no list.
  expect(sectionsOf([mine])).toEqual([])
})

test('a project on hold says since when, on its card and in the queue', () => {
  const value = board({
    rows: [row({ repo: 'delta', priority: 'hold', group: 'hold', left: 4 })],
    holds: { all: null, projects: { delta: { at: NOW - 12 * 60_000, wasWorking: true } } },
  })

  expect(boardView(value, NOW).cards[0]?.left).toBe('4 steps left, on hold (12 min ago)')
  expect(boardView(value, NOW).holdAll).toEqual({ isOn: false, text: null, age: null })
  expect(queueText(value, NOW, false).split('\n')).toContain('1. delta: 4 steps left, on hold (12 min ago) (you)')
  expect(queueText(value, NOW, false).split('\n')).toContain(
    'On hold by the user, start or resume nothing for: delta.',
  )
})

test('Hold all shows on the page, on the sessions tile and at the top of the queue', () => {
  const value = board({ holds: { all: NOW - 3 * 60_000, projects: {} } })
  const view = boardView(value, NOW)

  expect(view.holdAll).toEqual({ isOn: true, text: 'All sessions are held', age: 'set 3 min ago' })
  expect(tile(value, 'Sessions working')).toMatchObject({ sub: 'all held by you', tone: 'warn' })
  expect(queueText(value, NOW, false).split('\n')[0]).toBe(
    'ALL SESSIONS ARE HELD by the user (set 3 min ago): start or resume nothing, also not after a restart, until the user lets sessions run.',
  )
  expect(queueText(board(), NOW, false).includes('HELD')).toBe(false)
})

test('hand work shows each step with its label, its command and what the last run left', () => {
  const list = {
    id: 'c1',
    project: 'shared-config',
    title: 'Check the stick',
    postedAt: NOW - 60_000,
    closedAt: null,
    steps: [
      { kind: 'do' as const, text: 'Plug it in.', state: 'done' as const },
      {
        kind: 'command' as const,
        text: 'List it.',
        command: 'Get-ChildItem E:\\',
        cannotUndo: true,
        state: 'failed' as const,
        note: 'Use the blue stick.',
        result: { exitCode: 2, tail: ['not found'], at: NOW - 30_000 },
      },
      { kind: 'check' as const, text: 'Three files?', state: 'waiting' as const },
      { kind: 'command' as const, text: 'Fetch the tag.', command: 'sudo git fetch --tags', where: 'on the server', state: 'waiting' as const },
    ],
  }
  const view = boardView(board({ checklists: [list], running: ['c1:2'] }), NOW)
  const quiet = boardView(board(), NOW)

  expect(view.steps).toHaveLength(1)
  expect(view.steps[0]).toMatchObject({ id: 'c1', project: 'shared-config', title: 'Check the stick', progress: 'Step 2 of 4' })
  expect(view.steps[0]?.steps.map(step => [step.number, step.state, step.isActive, step.isRunning])).toEqual([
    [1, 'done', false, false],
    [2, 'failed', true, true],
    [3, 'waiting', false, false],
    [4, 'waiting', false, false],
  ])
  expect(view.steps[0]?.steps.map(step => step.where)).toEqual([null, null, null, 'on the server'])
  expect(view.steps[0]?.steps[1]).toMatchObject({
    command: 'Get-ChildItem E:\\',
    cannotUndo: true,
    note: 'Use the blue stick.',
    result: { title: 'Failed (exit code 2)', tail: ['not found'], age: '30 s ago' },
  })
  // The fingerprint belongs to this checklist, step and command; a step
  // without a command has none.
  expect(view.steps[0]?.steps[1]?.fingerprint).toMatch(/^[0-9a-f]{8}$/)
  expect(view.steps[0]?.steps[0]).toMatchObject({ command: null, fingerprint: null, result: null, note: null })
  // While its step runs the list is not the user's to do; once it is, the
  // project waits once: its card reads "your turn" and it has steps for the
  // user, and that is one thing waiting, not two.
  expect(view.tiles.find(one => one.label === 'Waiting on you')).toMatchObject({ value: '0', sub: 'nothing' })
  expect(
    boardView(board({ checklists: [list] }), NOW).tiles.find(one => one.label === 'Waiting on you'),
  ).toMatchObject({ value: '1', sub: '1 list of steps' })
  expect(quiet.steps).toEqual([])
})

test('a step that asks shows what to type, and once done the answer the user gave', () => {
  const list = {
    id: 'c1',
    project: 'shared-config',
    title: 'Run it',
    postedAt: NOW - 60_000,
    closedAt: null,
    steps: [
      { kind: 'command' as const, text: 'Run the tests.', command: 'npm test', asks: 'the last line it printed', answer: '12 passed', state: 'done' as const },
      { kind: 'do' as const, text: 'Read the label.', asks: 'the serial number', state: 'current' as const },
      // An answer left on a step the orchestrator set back is not the user's word now.
      { kind: 'do' as const, text: 'Look again.', asks: 'what it shows', answer: 'old', state: 'waiting' as const },
      { kind: 'do' as const, text: 'Plain.', state: 'waiting' as const },
    ],
  }
  const steps = boardView(board({ checklists: [list] }), NOW).steps[0]?.steps

  expect(steps?.map(step => [step.asks, step.answer])).toEqual([
    ['the last line it printed', '12 passed'],
    ['the serial number', null],
    ['what it shows', null],
    [null, null],
  ])
})

test('a step that asks tells the page how many lines to make its box: as given, or guessed from the label', () => {
  const list = {
    id: 'c1',
    project: 'shared-config',
    title: 'Run it',
    postedAt: NOW - 60_000,
    closedAt: null,
    steps: [
      { kind: 'command' as const, text: 'Run the tests.', command: 'npm test', asks: 'the last line', asksLines: 7, state: 'current' as const },
      { kind: 'command' as const, text: 'Run the build.', command: 'npm run build', asks: 'the error lines', state: 'waiting' as const },
      { kind: 'do' as const, text: 'Read the label.', asks: 'the serial number', state: 'waiting' as const },
      { kind: 'do' as const, text: 'Plain.', state: 'waiting' as const },
    ],
  }
  const steps = boardView(board({ checklists: [list] }), NOW).steps[0]?.steps

  expect(steps?.map(step => step.asksLines)).toEqual([7, 4, 1, null])
})

test('a done step shows the answer with its line breaks', () => {
  const answer = 'Directory: E:\\\n  three files\n0 errors'
  const step = { kind: 'do' as const, text: 'List it.', asks: 'what it printed', answer, state: 'done' as const }
  const steps = boardView(
    board({ checklists: [{ id: 'c1', project: 'shared-config', title: 't', postedAt: NOW, closedAt: null, steps: [step, { kind: 'do' as const, text: 'Next.', state: 'current' as const }] }] }),
    NOW,
  ).steps[0]?.steps

  expect(steps?.[0]?.answer).toBe(answer)
})

test('a step whose run was reported with keepAsks says so to the page', () => {
  const result = { exitCode: null, tail: ['See the new window.'], at: NOW }
  const step = { kind: 'command' as const, text: 'Run it.', command: 'npm run setup', asks: 'what it says', state: 'current' as const, result }
  const shown = (steps: (typeof step & { keepAsks?: true })[]) =>
    boardView(board({ checklists: [{ id: 'c1', project: 'shared-config', title: 't', postedAt: NOW, closedAt: null, steps }] }), NOW)
      .steps[0]?.steps.map(one => one.keepAsks)

  expect(shown([{ ...step, keepAsks: true }, step])).toEqual([true, false])
})

test('a run reports its end in words: typed, finished or failed', () => {
  const titleOf = (exitCode: number | null) =>
    boardView(
      board({
        checklists: [
          {
            id: 'c1', project: 'shared-config', title: 't', postedAt: NOW, closedAt: null,
            steps: [{ kind: 'command', text: 'x', command: 'dir', state: 'current', result: { exitCode, tail: [], at: NOW } }],
          },
        ],
      }),
      NOW,
    ).steps[0]?.steps[0]?.result?.title

  expect(titleOf(null)).toBe('Typed into the Terminal panel')
  expect(titleOf(0)).toBe('Finished (exit code 0)')
  expect(titleOf(1)).toBe('Failed (exit code 1)')
})

test('the restart band reads safe only with a session list from after the last answer, and sees a session that started again', () => {
  const saved = { alpha: { state: 'saved' as const, text: 'Pushed.', at: NOW - 60_000 } }
  const restart = { askedAt: NOW - 120_000, toldAt: NOW - 120_000, projects: saved }
  const list = (running: boolean) => ({
    at: NOW - 10_000,
    sessions: [{ project: 'alpha', title: 'alpha: work', state: running ? ('running' as const) : ('idle' as const), lastActivityAt: NOW - 10_000 }],
  })
  const bandOf = (part: Partial<Dashboard>) =>
    boardView(board({ rows: [row({ repo: 'alpha', status: { state: 'idle', text: '' } })], restart, ...part }), NOW).restart

  expect(bandOf({})).toMatchObject({
    title: 'Cannot tell yet whether sessions work: waiting for a fresh session list. Do not restart yet.',
    isSafe: false,
  })
  expect(bandOf({ sessions: list(false) })).toMatchObject({ title: 'Safe to restart now', isSafe: true })
  expect(bandOf({ sessions: list(true) })).toMatchObject({
    title: 'Do not restart: 1 session started work after the request.',
    isSafe: false,
    lines: [{ project: 'alpha', state: 'asked', text: 'started again after it saved' }],
  })
})

test('the restart band follows the request, and turns into a list once the app is back', () => {
  const projects = {
    alpha: { state: 'saved' as const, text: 'Pushed.', at: NOW },
    beta: { state: 'asked' as const, text: null, at: NOW },
  }
  const open = boardView(board({ restart: { askedAt: NOW, toldAt: NOW, projects } }), NOW).restart
  const back = boardView(board({ restart: { askedAt: NOW, toldAt: NOW, projects, restartedAt: NOW + 5 } }), NOW).restart
  // A project whose card says working now counts, also when it was not asked.
  const late = boardView(
    board({
      rows: [
        row({ repo: 'gamma', status: { state: 'working', text: 'building' }, statusAt: NOW - 1000 }),
        // "Working" read off GitHub alone: there is no session to ask.
        row({ repo: 'delta', status: { state: 'working', text: '#4 is not ready yet: review' }, statusAt: null }),
      ],
      restart: { askedAt: NOW, toldAt: NOW, projects: { alpha: projects.alpha } },
    }),
    NOW,
  ).restart
  expect(late?.lines.map(line => line.project)).toEqual(['alpha', 'gamma'])
  expect(late).toMatchObject({ isSafe: false })
  expect(late?.lines.at(-1)).toEqual({ project: 'gamma', state: 'asked', text: 'started working after the request' })

  expect(boardView(board(), NOW).restart).toBe(null)
  expect(open).toMatchObject({ isSafe: false, isOver: false })
  expect(open?.title).toBe('Restart asked: 1 of 2 sessions have saved. Do not restart yet.')
  expect(back).toMatchObject({ title: 'Restarted: the sessions are being resumed', isSafe: false, isOver: true })
  expect(back?.lines).toHaveLength(2)
})

test('the tiles show memory, CPU, merged steps and what waits on you', () => {
  const value = board()

  expect(tile(value, 'Memory free')).toEqual({
    label: 'Memory free',
    value: '2.1 GB',
    sub: 'of 15.9 GB · 5 s ago',
    tone: 'plain',
  })
  expect(tile(value, 'CPU load')).toEqual({
    label: 'CPU load',
    value: '60%',
    sub: '5 s ago',
    tone: 'plain',
  })
  expect(tile(value, 'Steps merged')).toEqual({
    label: 'Steps merged',
    value: '25%',
    sub: '1 of 4',
    tone: 'plain',
  })
  expect(tile(value, 'Waiting on you')).toEqual({
    label: 'Waiting on you',
    value: '0',
    sub: 'nothing',
    tone: 'plain',
  })
})

test('the tiles count released and public repos; Released names only the newest release', () => {
  const day = 86_400_000
  const value = board({
    rows: [
      row({ repo: 'alpha', visibility: 'PUBLIC', release: 'v1.0.1', releaseAt: new Date(NOW - 5 * day).toISOString() }),
      row({ repo: 'beta', visibility: 'PUBLIC', release: 'v2.0.0', releaseAt: new Date(NOW - 2 * day).toISOString() }),
      row({ repo: 'gamma' }),
    ],
  })

  expect(tile(value, 'Released')).toEqual({
    label: 'Released',
    value: '2',
    sub: 'newest: beta v2.0.0, 2 d ago',
    tone: 'plain',
  })
  expect(tile(value, 'Public repos')).toEqual({
    label: 'Public repos',
    value: '2 of 3',
    sub: '1 private',
    tone: 'plain',
  })
})

test('the newest release is the one published last, whatever the order of the rows', () => {
  const hour = 3_600_000
  const released = (rows: Row[]) => tile(board({ rows }), 'Released')

  // Published five hours ago beats a day ago, though it comes second.
  expect(
    released([
      row({ repo: 'kernel', release: 'v1.4.0', releaseAt: new Date(NOW - 24 * hour).toISOString() }),
      row({ repo: 'media', release: 'v0.9.1', releaseAt: new Date(NOW - 5 * hour).toISOString() }),
    ]),
  ).toMatchObject({ value: '2', sub: 'newest: media v0.9.1, 5 h ago' })
  // A drafted release is not out: it counts for nothing and names nothing.
  expect(
    released([
      row({ repo: 'kernel', release: 'v1.4.0', releaseAt: new Date(NOW - 24 * hour).toISOString() }),
      row({ repo: 'media', draft: { tagName: 'v2.0.0', checks: 'SUCCESS' } }),
    ]),
  ).toMatchObject({ value: '1', sub: 'newest: kernel v1.4.0, 24 h ago' })
  expect(released([row({ repo: 'media', draft: { tagName: 'v2.0.0', checks: 'SUCCESS' } })])).toMatchObject({
    value: '0',
    sub: 'no release yet',
  })
  // A release without a date, or with one that does not read, loses to any dated one.
  expect(
    released([
      row({ repo: 'kernel', release: 'v1.4.0' }),
      row({ repo: 'media', release: 'v0.9.1', releaseAt: 'not a date' }),
      row({ repo: 'alpha', release: 'v3.0.0', releaseAt: new Date(NOW - 48 * hour).toISOString() }),
    ]),
  ).toMatchObject({ value: '3', sub: 'newest: alpha v3.0.0, 2 d ago' })
  // When none has a date, the first is named, without an age.
  expect(released([row({ repo: 'kernel', release: 'v1.4.0' }), row({ repo: 'media', release: 'v0.9.1' })])).toMatchObject({
    value: '2',
    sub: 'newest: kernel v1.4.0',
  })
})

test('nothing released and nothing waiting read plainly', () => {
  const value = board({ waiting: [] })

  expect(tile(value, 'Released')?.value).toBe('0')
  expect(tile(value, 'Released')?.sub).toBe('no release yet')
  expect(tile(value, 'Waiting on you')).toEqual({
    label: 'Waiting on you',
    value: '0',
    sub: 'nothing',
    tone: 'plain',
  })
})

test('a busy PC is flagged: CPU at 85% or more, or under 1.5 GB free', () => {
  const busy = board({ pc: { freeGb: 1.2, totalGb: 15.9, cpu: 90 } })

  expect(tile(busy, 'CPU load')?.tone).toBe('warn')
  expect(tile(busy, 'Memory free')?.tone).toBe('warn')
})

test('PC values older than 45 seconds are shown as unavailable', () => {
  const old = board({ pcAt: NOW - 60_000 })

  expect(tile(old, 'Memory free')).toEqual({
    label: 'Memory free',
    value: 'n/a',
    sub: 'PC values unavailable',
    tone: 'warn',
  })
  expect(tile(old, 'CPU load')?.value).toBe('n/a')
})

test('each plan usage window gets a tile, flagged from 80%', () => {
  const value = board({
    usage: [
      { name: '5-hour', percent: 42 },
      { name: 'weekly', percent: 91 },
    ],
  })

  expect(tile(value, 'Plan usage, 5-hour')).toEqual({
    label: 'Plan usage, 5-hour',
    value: '42%',
    sub: "as of this session's last reply",
    tone: 'plain',
  })
  expect(tile(value, 'Plan usage, weekly')?.tone).toBe('warn')
})

test('a plan usage tile says when its window resets, where that is known', () => {
  const value = board({ usage: [{ name: 'weekly, Opus', percent: 12, resets: 'Thu 15:00' }] })

  expect(tile(value, 'Plan usage, weekly, Opus')?.sub).toBe("resets Thu 15:00 · as of this session's last reply")
})

test('every kind of usage limit gets a plain name', () => {
  expect(usageName('five_hour')).toBe('5-hour')
  expect(usageName('seven_day')).toBe('weekly')
  expect(usageName('seven_day_opus')).toBe('weekly, Opus')
  expect(usageName('seven_day_sonnet')).toBe('weekly, Sonnet')
  expect(usageName('spend_limit')).toBe('spend limit')
  // A kind nobody knows yet still reads as words.
  expect(usageName('ten_minute_burst')).toBe('ten minute burst')
  expect(usageName('')).toBe('unnamed')
})

test('a reset time reads as the local weekday and 24-hour time', () => {
  // A Thursday, 14:00 in UTC; one hour east of UTC that is 15:00.
  const at = Date.parse('2026-11-26T14:00:00Z')

  expect(resetWords(at, -60)).toBe('Thu 15:00')
  expect(resetWords(at, 0)).toBe('Thu 14:00')
  // Five hours west: the evening before.
  expect(resetWords(Date.parse('2026-11-26T02:05:00Z'), 300)).toBe('Wed 21:05')
})

test('the footer gives the age of the GitHub values and flags stale ones', () => {
  expect(boardView(board(), NOW).footer).toEqual({
    text: 'GitHub checked 40 s ago',
    tone: 'dim',
  })
  expect(boardView(board({ githubAt: NOW - 200_000 }), NOW).footer).toEqual({
    text: 'GitHub checked 3 min ago · stale',
    tone: 'warn',
  })
  expect(boardView(board({ githubAt: null }), NOW).footer.text).toBe(
    'GitHub checked never · stale',
  )
})

test('a project card shows name, visibility, badge, steps and status', () => {
  expect(boardView(board(), NOW).cards.map(withoutViews)).toEqual([
    {
      repo: 'shared-config',
      meta: 'private',
      badge: { label: 'Your turn', tone: 'warn' },
      segments: [
        { state: 'done', title: 'Phase 0: setup: merged' },
        { state: 'active', title: 'Phase 1: hooks: in progress or in review (#1)' },
        { state: 'planned', title: 'Phase 2: release: planned' },
        { state: 'planned', title: 'Seal feature: planned' },
      ],
      progress: '1 of 4 merged, 25%',
      status: 'review #1, CI green',
      statusAge: null,
      note: null,
      activity: [],
      moreActivity: [],
      merge: null,
      mergeNote: null,
      // No further open pull requests.
      otherPulls: null,
      // Its session offers no ideas.
      ideas: null,
      rank: '#1',
      left: '3 steps left',
      waits: null,
      priority: {
        value: 'auto',
        options: [
          { value: 'auto', label: 'Auto' },
          { value: 'first', label: 'Do first' },
          { value: 'hold', label: 'Hold' },
        ],
      },
      ready: [],
      // Without a pull request nothing lacks.
      lacks: null,
      unread: 0,
      detail: {
        summary: null,
        // Without a plan text there is nothing under the steps.
        planIntro: null,
        planExtras: [],
        // The track keeps the order of the plan, unlike the bar above.
        track: [
          { state: 'active', name: 'Phase 1: hooks', note: 'in progress or in review, #1', detail: null, stats: [] },
          { state: 'planned', name: 'Phase 2: release', note: 'planned', detail: null, stats: [] },
          { state: 'done', name: 'Phase 0: setup', note: 'merged', detail: null, stats: [] },
          { state: 'planned', name: 'Seal feature', note: 'planned', detail: null, stats: [] },
        ],
        history: [],
        totals: null,
        week: null,
        hasOlder: false,
        pull: null,
        morePulls: [],
        requests: [],
        ideas: [],
      },
    },
  ])
})

test('a card counts every open step as left, also those that wait, and says what the next waits for', () => {
  const value = board({
    rows: [
      row({ repo: 'some', left: 3, workable: 2, waitsOn: 'standard: Release 2.0', isNextWaiting: true }),
      row({ repo: 'all', group: 'waiting', left: 1, workable: 0, waitsOn: 'standard: Release 2.0' }),
      row({ repo: 'maybe', group: 'waiting', left: 2, workable: 0, waitsOn: 'later: Core', isWaitUnsure: true }),
    ],
  })
  const cards = boardView(value, NOW).cards

  expect(cards.map(card => [card.left, card.waits])).toEqual([
    ['3 steps left', 'the next waits for standard: Release 2.0'],
    ['1 step left', 'waits for standard: Release 2.0'],
    ['2 steps left', 'may wait for later: Core (not read yet)'],
  ])
  expect(queueText(value, NOW, false).split('\n')).toContain(
    '2. all: 1 step left, waits for standard: Release 2.0 (you)',
  )
})

test('a card says its place in the order, the work left and what it waits for', () => {
  const cards = boardView(
    board({
      rows: [
        row({ repo: 'alpha', priority: 'first', group: 'first', left: 1 }),
        row({ repo: 'beta', left: 2, waitsOn: 'alpha: Phase 2' }),
        row({ repo: 'gamma', group: 'waiting', left: 1, workable: 0, waitsOn: 'alpha: Phase 2' }),
        row({ repo: 'delta', priority: 'hold', group: 'hold', left: 4 }),
        row({ repo: 'omega', group: 'finished', left: 0, workable: 0 }),
      ],
    }),
    NOW,
  ).cards

  expect(cards.map(card => card.rank)).toEqual(['#1', '#2', '#3', '#4', '#5'])
  expect(cards.map(card => card.left)).toEqual([
    '1 step left',
    '2 steps left',
    '1 step left',
    '4 steps left, on hold',
    'plan complete',
  ])
  expect(cards.map(card => card.waits)).toEqual([
    null,
    'a step waits for alpha: Phase 2',
    'waits for alpha: Phase 2',
    null,
    null,
  ])
  expect(cards.map(card => card.priority.value)).toEqual(['first', 'auto', 'auto', 'hold', 'auto'])
})

test("a card carries the project's window: summary, the plan as a track, and its history", () => {
  const card = boardView(
    board({
      rows: [
        row({
          summary: 'Hooks and checks every repo copies.',
          steps: [
            // What the step took, as short phrases.
            { name: 'Phase 0: setup', state: 'done', pr: null, stats: ['took 2 d 4 h', 'out 12M · new in 75M · cached 1.2B'] },
            // What the project's plan text says about this phase.
            { name: 'Phase 1: hooks', state: 'active', pr: 1, detail: 'Installs the hooks.\n\n- commit check' },
            { name: 'Adopt', state: 'planned', pr: null, waits: 'alpha: Phase 2' },
            { name: 'Seal feature', state: 'planned', pr: null },
          ],
          planIntro: 'Three phases to a first release.',
          planExtras: [{ name: 'Later idea', text: 'A web view.' }],
          history: [
            // The session's own account of the step, opened with a click.
            { at: NOW - 60_000, kind: 'step', text: 'Wrote the tests', detail: 'Added 12 tests.' },
            { at: NOW - 3 * 60 * 60 * 1000, kind: 'merge', text: 'Merged #7' },
          ],
          // One list of phrases per history line, in the same order.
          historyStats: [['took 40 min', 'out 100 · new in 10 · cached 1k']],
          totals: { tokens: 'out 18M · new in 104M · cached 2.7B', since: '24 d 3 h' },
          hasOlder: true,
          unread: 1,
          seenAt: NOW - 60 * 60 * 1000,
        }),
      ],
    }),
    NOW,
  ).cards[0]

  expect(card?.unread).toBe(1)
  expect(withoutViews(card)?.detail).toEqual({
    summary: 'Hooks and checks every repo copies.',
    planIntro: 'Three phases to a first release.',
    planExtras: [{ name: 'Later idea', text: 'A web view.' }],
    track: [
      { state: 'done', name: 'Phase 0: setup', note: 'merged', detail: null, stats: ['took 2 d 4 h', 'out 12M · new in 75M · cached 1.2B'] },
      { state: 'active', name: 'Phase 1: hooks', note: 'in progress or in review, #1', detail: 'Installs the hooks.\n\n- commit check', stats: [] },
      { state: 'waiting', name: 'Adopt', note: 'waits for alpha: Phase 2', detail: null, stats: [] },
      { state: 'planned', name: 'Seal feature', note: 'planned', detail: null, stats: [] },
    ],
    history: [
      // `at` tells two entries with the same words apart.
      { at: NOW - 60_000, kind: 'Step', text: 'Wrote the tests', age: '60 s ago', isNew: true, detail: 'Added 12 tests.', stats: ['took 40 min', 'out 100 · new in 10 · cached 1k'] },
      // A line the row has no figures for.
      { at: NOW - 3 * 60 * 60 * 1000, kind: 'Merge', text: 'Merged #7', age: '3 h ago', isNew: false, detail: null, stats: [] },
    ],
    totals: { tokens: 'out 18M · new in 104M · cached 2.7B', since: '24 d 3 h' },
    week: null,
    hasOlder: true,
    pull: null,
    morePulls: [],
    requests: [],
    ideas: [],
  })
})

test("the window looks into the project's pull request: its text, its files and the review's findings", () => {
  const open = {
    number: 7,
    title: 'Phase 2: release',
    author: 'alex',
    branch: 'phase/2-release',
    ci: 'pass',
    isGreen: true,
    hasConflicts: false,
    method: 'SQUASH' as const,
    headOid: 'abc123',
  }
  const pullOf = (part: Partial<Row>) =>
    boardView(board({ rows: [row({ pr: open, ...part })] }), NOW).cards[0]?.detail.pull
  const files = Array.from({ length: 40 }, (_, index) => ({ path: `f${index}`, additions: index, deletions: 1 }))

  expect(
    pullOf({
      look: { body: 'Adds the checks.', additions: 40, deletions: 7, fileCount: 55, files },
      findings: ['Fix the guard.'],
    }),
  ).toEqual({
    title: '#7 Phase 2: release',
    summary: 'Adds the checks.',
    total: '55 files changed, +40 -7 lines',
    files: files.map(file => ({ path: file.path, change: `+${file.additions} -1` })),
    more: 'and 15 more files',
    findings: ['Fix the guard.'],
  })
  // One file, no text, nothing found: no empty lines are made up.
  expect(
    pullOf({ look: { body: '', additions: 1, deletions: 0, fileCount: 1, files: [{ path: 'a', additions: 1, deletions: 0 }] } }),
  ).toEqual({
    title: '#7 Phase 2: release',
    summary: null,
    total: '1 file changed, +1 -0 lines',
    files: [{ path: 'a', change: '+1 -0' }],
    more: null,
    findings: [],
  })
  // Not looked up yet: the title is known from the board, the rest is not.
  expect(pullOf({})).toEqual({
    title: '#7 Phase 2: release',
    summary: null,
    total: null,
    files: [],
    more: null,
    findings: [],
  })
})

test("only the newest twenty entries carry their account, so a long history stays small", () => {
  const history = Array.from({ length: 25 }, (_, index) => ({
    at: NOW - index * 1000,
    kind: 'step' as const,
    text: `step ${index}`,
    detail: `account ${index}`,
  }))
  const shown = boardView(board({ rows: [row({ history })] }), NOW).cards[0]?.detail.history ?? []

  expect(shown.map(line => line.detail).slice(18, 22)).toEqual(['account 18', 'account 19', null, null])
  expect(shown.length).toBe(25)
})

test('a lean board leaves out the plan texts and the accounts, and nothing else', () => {
  const full = board({
    rows: [
      row({
        steps: [{ name: 'Phase 1: hooks', state: 'active', pr: 1, detail: 'Installs the hooks.', stats: ['3 h so far'] }],
        planIntro: 'One phase.',
        planExtras: [{ name: 'Later idea', text: 'A web view.' }],
        history: [{ at: NOW - 1000, kind: 'step', text: 'Wrote the tests', detail: 'Added 12 tests.' }],
        historyStats: [['took 40 min']],
        summary: 'What it is.',
      }),
    ],
  })
  const lean = boardView(full, NOW, 2).cards[0]?.detail
  // One step less: only the pull requests' texts are left out, the rest stays.
  const lighter = boardView(full, NOW, 1).cards[0]?.detail
  expect(lighter?.planIntro).toBe('One phase.')
  expect(lighter?.track[0]?.detail).toBe('Installs the hooks.')
  expect(lighter?.history[0]?.detail).toBe('Added 12 tests.')

  expect(lean?.planIntro).toBe(null)
  expect(lean?.planExtras).toEqual([])
  expect(lean?.track).toEqual([
    { state: 'active', name: 'Phase 1: hooks', note: 'in progress or in review, #1', detail: null, stats: ['3 h so far'] },
  ])
  expect(lean?.history[0]).toMatchObject({ text: 'Wrote the tests', detail: null, stats: ['took 40 min'] })
  expect(lean?.summary).toBe('What it is.')
  // The same board in full, for comparison.
  expect(boardView(full, NOW).cards[0]?.detail.track[0]?.detail).toBe('Installs the hooks.')
})

test('a board too large for the page leaves out as little as makes it fit, worked out anew each time', () => {
  // Plain letters count one byte, other characters up to three: 8 rows of
  // 60,000 such characters are far over the 900,000 bytes the page takes.
  const heavy = board({
    rows: Array.from({ length: 8 }, (_, index) =>
      row({ repo: `repo-${index}`, steps: [{ name: 'Phase 1', state: 'planned', pr: null, detail: 'ä'.repeat(60_000) }] }),
    ),
  })
  const small = board()

  // Too large because of the plan texts: everything long goes (level 2).
  const fitted = fitBoard(heavy, NOW, false)
  expect(fitted.level).toBe(2)
  expect(fitted.body.length).toBeLessThan(100_000)
  expect(JSON.parse(fitted.body).cards[0].detail.track[0].detail).toBe(null)
  // Older lines are open somewhere: those are folded away first, by the caller.
  expect(fitBoard(heavy, NOW, true).level).toBe(0)
  // A board that fits is sent as it is, whatever was left out before.
  const plain = fitBoard(small, NOW, false)
  expect(plain.level).toBe(0)
  expect(JSON.parse(plain.body)).toEqual(JSON.parse(JSON.stringify(boardView(small, NOW))))
  // Just under the limit in letters, over it in bytes.
  const wide = board({ rows: [row({ steps: [{ name: 'P', state: 'planned', pr: null, detail: 'ä'.repeat(400_000) }] })] })
  expect(fitBoard(wide, NOW, false).level).toBe(2)
  const narrow = board({ rows: [row({ steps: [{ name: 'P', state: 'planned', pr: null, detail: 'a'.repeat(400_000) }] })] })
  expect(fitBoard(narrow, NOW, false).level).toBe(0)

  // Too large only because of the pull requests' own texts: those go first
  // (level 1), and the plan texts and the steps' accounts stay.
  const look = { body: 'ä'.repeat(100_000), additions: 1, deletions: 0, fileCount: 1, files: [{ path: 'a', additions: 1, deletions: 0 }] }
  const wordy = board({
    rows: Array.from({ length: 4 }, (_, index) =>
      row({ repo: `repo-${index}`, pr: openPr, look, steps: [{ name: 'Phase 1', state: 'planned', pr: null, detail: 'Kept.' }] }),
    ),
  })
  const lighter = fitBoard(wordy, NOW, false)
  expect(lighter.level).toBe(1)
  const card = JSON.parse(lighter.body).cards[0]
  expect(card.detail.track[0].detail).toBe('Kept.')
  // The page is told that a text exists and was left out, so it does not say "no text".
  expect(card.detail.pull.summary).toBe('The text is left out: the board is too large for the page.')
  expect(card.detail.pull.total).toBe('1 file changed, +1 -0 lines')
})

test('only what the project did is marked new, and nothing is before the first look', () => {
  const history = [
    { at: NOW - 1000, kind: 'step' as const, text: 'a step' },
    { at: NOW - 2000, kind: 'note' as const, text: 'a note' },
    { at: NOW - 3000, kind: 'answer' as const, text: 'your answer' },
    { at: NOW - 4000, kind: 'merge' as const, text: 'your merge' },
    { at: NOW - 5000, kind: 'request' as const, text: 'your request' },
    { at: NOW - 6000, kind: 'message' as const, text: 'your message' },
  ]
  const marks = (seenAt: number | null) =>
    boardView(board({ rows: [row({ history, seenAt })] }), NOW).cards[0]?.detail.history.map(line => line.isNew)

  expect(marks(NOW - 60_000)).toEqual([true, true, false, false, false, false])
  // Never opened: the whole history would be "new", so nothing is.
  expect(marks(null)).toEqual([false, false, false, false, false, false])
})

test('a merged step is shown as merged even when the plan says it waits', () => {
  const track = boardView(
    board({ rows: [row({ steps: [{ name: 'Adopt', state: 'done', pr: 3, waits: 'alpha: Phase 2' }] })] }),
    NOW,
  ).cards[0]?.detail.track

  expect(track).toEqual([{ state: 'done', name: 'Adopt', note: 'merged', detail: null, stats: [] }])
})

test('a project without a summary or a history says so instead of showing nothing', () => {
  const detail = boardView(board(), NOW).cards[0]?.detail

  expect(detail?.summary).toBe(null)
  expect(detail?.history).toEqual([])
  expect(detail?.hasOlder).toBe(false)
  expect(boardView(board(), NOW).cards[0]?.unread).toBe(0)
})

const REQUEST = {
  id: 'r1',
  project: 'shared-config',
  text: 'Add a dry run.',
  state: 'saved' as const,
  askedAt: NOW - 600_000,
  changedAt: NOW - 600_000,
  note: null,
}

test("a project's window lists its feature requests, newest first, with where each stands", () => {
  const value = board({
    requests: [
      REQUEST,
      { ...REQUEST, id: 'r2', state: 'plan', askedAt: NOW - 120_000, note: 'Planned as phase 8.' },
      { ...REQUEST, id: 'r3', project: 'another-project', askedAt: NOW },
    ],
  })

  expect(boardView(value, NOW).cards[0]?.detail.requests).toEqual([
    { id: 'r2', text: 'Add a dry run.', state: 'plan with you', tone: 'warn', age: 'asked 2 min ago', note: 'Planned as phase 8.' },
    { id: 'r1', text: 'Add a dry run.', state: 'saved', tone: 'plain', age: 'asked 10 min ago', note: null },
  ])
  expect(boardView(board(), NOW).cards[0]?.detail.requests).toEqual([])
})

test('every state of a request has its tone', () => {
  const states = ['saved', 'planning', 'plan', 'approved', 'built', 'dropped'] as const
  const tones = states.map(
    state =>
      boardView(board({ requests: [{ ...REQUEST, state }] }), NOW).cards[0]?.detail.requests[0]?.tone,
  )

  expect(tones).toEqual(['plain', 'accent', 'warn', 'accent', 'good', 'dim'])
})

test('projects the user asked for are listed, oldest first', () => {
  const value = board({
    proposals: [
      { id: 'p2', name: 'second-one', text: 'Another idea.', askedAt: NOW - 60_000 },
      { id: 'p1', name: 'photo-sorter', text: 'Sort photos by date.', askedAt: NOW - 600_000 },
    ],
  })

  expect(boardView(value, NOW).proposals).toEqual([
    { id: 'p1', name: 'photo-sorter', text: 'Sort photos by date.', age: 'asked 10 min ago' },
    { id: 'p2', name: 'second-one', text: 'Another idea.', age: 'asked 60 s ago' },
  ])
  expect(boardView(board(), NOW).proposals).toEqual([])
})

test('the queue text names requests nobody planned yet and projects asked for', () => {
  const value = board({
    requests: [REQUEST, { ...REQUEST, id: 'r2', state: 'planning' }, { ...REQUEST, id: 'r3' }],
    proposals: [{ id: 'p1', name: 'photo-sorter', text: 'Sort photos by date.', askedAt: NOW }],
  })
  const lines = queueText(value, NOW, false).split('\n')

  expect(lines).toContain('Requests not planned yet: shared-config r1, shared-config r3.')
  expect(lines).toContain('New projects asked for: photo-sorter (p1).')
  expect(lines.at(-1)).toBe('Wake-ups: on.')
  expect(queueText(board(), NOW, false).includes('Requests')).toBe(false)
})

test('the queue text gives the order, the slots, the PC load and the wake-up switch', () => {
  const value = board({
    rows: [
      row({ repo: 'alpha', priority: 'first', group: 'first', left: 1, status: { state: 'working', text: 'x' } }),
      row({ repo: 'beta', left: 2, waitsOn: 'alpha: Phase 2', status: { state: 'idle', text: 'x' } }),
      row({ repo: 'gamma', group: 'waiting', left: 1, workable: 0, waitsOn: 'alpha: Phase 2', status: { state: 'idle', text: 'x' } }),
      row({ repo: 'delta', priority: 'hold', group: 'hold', left: 4, status: { state: 'you', text: 'x' } }),
      row({ repo: 'omega', group: 'finished', left: 0, workable: 0, status: { state: 'idle', text: 'x' } }),
    ],
  })

  expect(queueText(value, NOW, false).split('\n')).toEqual([
    'Order of work (the first goes next):',
    '1. alpha: do first, 1 step left (working)',
    '2. beta: 2 steps left, a step waits for alpha: Phase 2 (idle)',
    '3. gamma: 1 step left, waits for alpha: Phase 2 (idle)',
    '4. delta: 4 steps left, on hold (you)',
    '5. omega: plan complete (idle)',
    'On hold by the user, start or resume nothing for: delta.',
    'Sessions working: 5 of 6; 1 slot free.',
    'PC: CPU 60%, 2.1 GB free, read 5 s ago.',
    'Wake-ups: on.',
  ])
})

test('the queue text flags low memory, an unknown load and quiet wake-ups', () => {
  const slots = { ...board().slots, isMemoryLow: true }
  const lines = queueText(board({ slots, pcAt: NOW - 120_000 }), NOW, true).split('\n')

  expect(lines).toContain('PC: load unknown.')
  expect(lines).toContain(
    'Memory is low (under 2 GB free): archive sessions that have nothing to do.',
  )
  expect(lines.at(-1)).toBe('Wake-ups: off (quiet).')
})

test('the sessions tile shows how many work against the cap, and why nothing new may start', () => {
  const slots = board().slots

  expect(tile(board(), 'Sessions working')).toEqual({
    label: 'Sessions working',
    value: '5 of 6',
    sub: '1 slot free',
    tone: 'plain',
  })
  expect(tile(board({ slots: { ...slots, working: 0, free: 6 } }), 'Sessions working')?.sub).toBe(
    '6 slots free',
  )
  expect(
    tile(
      board({ slots: { ...slots, free: 0, mayStart: false, reason: 'no new starts: CPU 91%' } }),
      'Sessions working',
    ),
  ).toMatchObject({ sub: 'no new starts: CPU 91%', tone: 'warn' })
  expect(
    tile(
      board({ slots: { ...slots, isLoadKnown: false, reason: 'PC load unknown' } }),
      'Sessions working',
    ),
  ).toMatchObject({ value: '5 of 6', sub: '1 slot free · PC load unknown', tone: 'plain' })
  expect(
    tile(board({ slots: { ...slots, working: 7, free: 0 } }), 'Sessions working'),
  ).toMatchObject({ value: '7 of 6', sub: 'over the cap', tone: 'warn' })
})

test('a card shows its three newest steps and keeps the rest for a click', () => {
  const steps = Array.from({ length: 5 }, (_, index) => ({
    text: `step ${index + 1}`,
    at: NOW - (5 - index) * 60_000,
  }))
  const card = boardView(board({ rows: [row({ activity: steps })] }), NOW).cards[0]

  expect(card?.activity).toEqual(['step 5 · 60 s ago', 'step 4 · 2 min ago', 'step 3 · 3 min ago'])
  expect(card?.moreActivity).toEqual(['step 2 · 4 min ago', 'step 1 · 5 min ago'])
})

const openPr = {
  number: 7,
  title: 'Phase 2: release',
  author: 'alex',
  branch: 'phase/2-release',
  ci: 'CI green',
  isGreen: true,
  hasConflicts: false,
  method: 'SQUASH' as const,
  headOid: 'abc123',
}
const part = (name: 'Checks' | 'Review' | 'Changelog' | 'Privacy', state: 'ok' | 'missing' | 'failed', text: string) => ({
  name,
  state,
  text,
})
const READY = {
  isReady: true,
  parts: [
    part('Checks', 'ok', 'pass'),
    part('Review', 'ok', 'no blocking findings'),
    part('Changelog', 'ok', 'entry present'),
    part('Privacy', 'ok', 'clean'),
  ],
}
const NOT_READY = {
  isReady: false,
  parts: [
    part('Checks', 'ok', 'pass'),
    part('Review', 'missing', 'not reviewed at this commit'),
    part('Changelog', 'ok', 'entry present'),
    part('Privacy', 'failed', 'findings'),
  ],
}

test('a pull request that is ready gets a Merge button and a confirm text that says so', () => {
  const card = boardView(board({ rows: [row({ pr: openPr, ready: READY })] }), NOW).cards[0]

  expect(card?.merge).toEqual({
    repo: 'shared-config',
    pr: 7,
    // The commit goes back with the click, so the mod can tell whether the
    // pull request is still what this card showed.
    headOid: 'abc123',
    label: 'Merge',
    leads: true,
    confirm:
      'Merge shared-config #7 "Phase 2: release" by alex, from branch phase/2-release, into main (squash)? Ready to merge. Checks: pass. Review: no blocking findings. Changelog: entry present. Privacy: clean.',
  })
  expect(card?.mergeNote).toBe(null)
  expect(card?.ready).toEqual([
    { state: 'ok', text: 'Checks: pass' },
    { state: 'ok', text: 'Review: no blocking findings' },
    { state: 'ok', text: 'Changelog: entry present' },
    { state: 'ok', text: 'Privacy: clean' },
  ])
})

test('green checks alone are not enough: the button reads Merge anyway and names what is missing', () => {
  const card = boardView(
    board({ rows: [row({ pr: { ...openPr, method: 'MERGE' }, ready: NOT_READY })] }),
    NOW,
  ).cards[0]

  expect(card?.merge?.label).toBe('Merge anyway')
  expect(card?.merge?.confirm).toBe(
    'Merge shared-config #7 "Phase 2: release" by alex, from branch phase/2-release, into main (merge commit)? NOT ready to merge. Review: not reviewed at this commit. Privacy: findings.',
  )
  expect(card?.ready.map(line => line.state)).toEqual(['ok', 'missing', 'ok', 'failed'])
})

test('a pull request without a ready check counts as not ready', () => {
  const card = boardView(board({ rows: [row({ pr: openPr, ready: null })] }), NOW).cards[0]

  expect(card?.merge?.label).toBe('Merge anyway')
  expect(card?.merge?.confirm.endsWith('NOT ready to merge. Nothing has been checked.')).toBe(true)
})

// GitHub started none of the checks; the other three parts hold.
const UNCHECKED = {
  isReady: false,
  isNotStarted: true as const,
  parts: [
    part('Checks', 'missing', 'not started by GitHub'),
    part('Review', 'ok', 'no blocking findings'),
    part('Changelog', 'ok', 'entry present'),
    part('Privacy', 'ok', 'clean'),
  ],
}

test('when GitHub started no checks and the rest holds, the button reads Merge without checks and says what that means', () => {
  const card = boardView(board({ rows: [row({ pr: openPr, ready: UNCHECKED })] }), NOW).cards[0]

  expect(card?.merge?.label).toBe('Merge without checks')
  expect(card?.merge?.confirm).toBe(
    'Merge shared-config #7 "Phase 2: release" by alex, from branch phase/2-release, into main (squash)? NOT tested by GitHub: it started none of the checks of this pull request. Review, changelog and privacy hold.',
  )
  // The line is not a failure: nothing ran that could have failed.
  expect(card?.ready[0]).toEqual({ state: 'missing', text: 'Checks: not started by GitHub' })
})

// Everything holds, but the orchestrator says it waits for something.
const WAITING = {
  isReady: false,
  parts: [...READY.parts, { name: 'Waits for' as const, state: 'missing' as const, text: 'the stick check' }],
}

test('Merge and Merge without checks lead with the filled button; Merge anyway does not', () => {
  const leadsOf = (ready: Ready) => {
    const pulls = [{ pr: openPr, ready, look: null, findings: [], mergeError: null }]
    const shown = board({ rows: [row({ pr: openPr, ready, pulls })] })

    return [boardView(shown, NOW).cards[0]?.merge?.leads, viewsOf(shown)?.now.pulls[0]?.leads]
  }

  expect(leadsOf(READY)).toEqual([true, true])
  expect(leadsOf(UNCHECKED)).toEqual([true, true])
  expect(leadsOf(NOT_READY)).toEqual([false, false])
})

test('a pull request that waits for something reads Merge anyway, with the wait as its fifth line', () => {
  const card = boardView(board({ rows: [row({ pr: openPr, ready: WAITING })] }), NOW).cards[0]

  expect(card?.merge?.label).toBe('Merge anyway')
  expect(card?.merge?.confirm.endsWith('NOT ready to merge. Waits for: the stick check.')).toBe(true)
  expect(card?.ready).toEqual([
    { state: 'ok', text: 'Checks: pass' },
    { state: 'ok', text: 'Review: no blocking findings' },
    { state: 'ok', text: 'Changelog: entry present' },
    { state: 'ok', text: 'Privacy: clean' },
    { state: 'missing', text: 'Waits for: the stick check' },
  ])
})

test('what a pull request still lacks starts with what it waits for', () => {
  const lacksOf = (ready: Row['ready'], pr: Row['pr'] = openPr) =>
    boardView(board({ rows: [row({ pr, ready })] }), NOW).cards[0]?.lacks

  expect(lacksOf(WAITING)).toEqual({ waits: 'waits for the stick check', failed: [], missing: [] })
  expect(lacksOf({ ...NOT_READY, parts: [...NOT_READY.parts, WAITING.parts[4]] } as never)).toEqual({
    waits: 'waits for the stick check',
    failed: ['privacy'],
    missing: ['review'],
  })
  expect(lacksOf(NOT_READY)).toEqual({ waits: null, failed: ['privacy'], missing: ['review'] })
  expect(lacksOf(UNCHECKED)).toEqual({ waits: null, failed: [], missing: ['checks'] })
  // Nothing lacks: ready, or no pull request at all.
  expect(lacksOf(READY)).toBe(null)
  expect(lacksOf(null, null)).toBe(null)
})

test('a pull request that waits for something has no merge row in "Needs you"; once it no longer waits, it has', () => {
  const needs = (ready: NonNullable<Row['ready']>) =>
    needsOf(
      board({ rows: [row({ status: { state: 'working', text: 'x' }, pr: openPr, ready, pulls: [{ pr: openPr, ready, look: null, findings: [], mergeError: null }] })] }),
      NOW,
    )

  expect(needs(WAITING).filter(one => one.kind === 'merge')).toEqual([])
  expect(needs(READY).filter(one => one.kind === 'merge')).toHaveLength(1)
})

test('a further pull request that waits for something reads "not ready" and shows its five lines in the window', () => {
  const second = { ...openPr, number: 8, headOid: 'def456' }
  const card = boardView(
    board({
      rows: [
        row({
          pr: openPr,
          ready: READY,
          pulls: [
            { pr: openPr, ready: READY, look: null, findings: [], mergeError: null },
            { pr: second, ready: WAITING, look: null, findings: [], mergeError: null },
          ],
        }),
      ],
    }),
    NOW,
  ).cards[0]

  expect(card?.otherPulls).toBe('1 more open: #8 not ready')
  expect(card?.detail.morePulls[0]?.ready.at(-1)).toEqual({ state: 'missing', text: 'Waits for: the stick check' })
  expect(card?.detail.morePulls[0]?.merge?.label).toBe('Merge anyway')
})

test('checks that never started do not excuse a missing review: the button stays at Merge anyway', () => {
  const unreviewed = {
    ...UNCHECKED,
    parts: [UNCHECKED.parts[0], part('Review', 'missing', 'not reviewed at this commit'), ...UNCHECKED.parts.slice(2)],
  }
  const card = boardView(board({ rows: [row({ pr: openPr, ready: unreviewed as never })] }), NOW).cards[0]

  expect(card?.merge?.label).toBe('Merge anyway')
  expect(card?.merge?.confirm.endsWith(
    'NOT ready to merge. Checks: not started by GitHub. Review: not reviewed at this commit.',
  )).toBe(true)
})

test('the line on further pull requests tells one that only lacks its checks from one that is not ready', () => {
  const second = { ...openPr, number: 8, headOid: 'def456' }
  const third = { ...openPr, number: 9, headOid: 'fed789' }
  const card = boardView(
    board({
      rows: [
        row({
          pr: openPr,
          ready: READY,
          pulls: [
            { pr: openPr, ready: READY, look: null, findings: [], mergeError: null },
            { pr: second, ready: UNCHECKED, look: null, findings: [], mergeError: null },
            { pr: third, ready: NOT_READY, look: null, findings: [], mergeError: null },
          ],
        }),
      ],
    }),
    NOW,
  ).cards[0]

  expect(card?.otherPulls).toBe('2 more open: #8 all done except checks, #9 not ready')
})

test('a pull request with conflicts gets no button, and the card says why', () => {
  const card = boardView(
    board({ rows: [row({ pr: { ...openPr, hasConflicts: true } })] }),
    NOW,
  ).cards[0]

  expect(card?.merge).toBe(null)
  expect(card?.mergeNote).toBe('#7 has conflicts and cannot be merged yet.')
})

test('a merge that failed stays on the card with its reason', () => {
  const card = boardView(
    board({
      rows: [row({ pr: openPr, ready: READY, mergeError: 'branch protection requires a review' })],
    }),
    NOW,
  ).cards[0]

  expect(card?.merge?.label).toBe('Merge')
  expect(card?.mergeNote).toBe('Merge failed: branch protection requires a review')
})

test("a project's open ideas show in its window and as a count on its card; proposals for the setup stand apart", () => {
  const idea = { id: 'i1', project: 'shared-config', kind: 'idea' as const, title: 'A dry run', text: 'List what would be copied.\n\nChange nothing.', askedAt: NOW - 3 * 60 * 60 * 1000, state: 'open' as const, answeredAt: null }
  const view = boardView(
    board({
      rows: [row(), row({ repo: 'other' })],
      ideas: [
        { ...idea, id: 'i2', title: 'Colour in the log', askedAt: NOW - 60_000 },
        idea,
        { ...idea, id: 'i3', project: '*', kind: 'proposal' as const, title: 'A hook that runs the tests' },
      ],
    }),
    NOW,
  )

  // Oldest first, as they were offered.
  expect(view.cards[0]?.detail.ideas).toEqual([
    { id: 'i1', title: 'A dry run', text: 'List what would be copied.\n\nChange nothing.', age: 'offered 3 h ago' },
    { id: 'i2', title: 'Colour in the log', text: 'List what would be copied.\n\nChange nothing.', age: 'offered 60 s ago' },
  ])
  expect(view.cards[0]?.ideas).toBe('2 ideas')
  expect(view.cards[1]?.ideas).toBe(null)
  expect(view.cards[1]?.detail.ideas).toEqual([])
  expect(view.ideas).toEqual([
    { id: 'i3', title: 'A hook that runs the tests', text: 'List what would be copied.\n\nChange nothing.', age: 'offered 3 h ago' },
  ])
  // One idea reads "1 idea"; ideas are no decisions and add nothing to the tile that counts what waits.
  const one = boardView(board({ ideas: [idea] }), NOW)
  expect(one.cards[0]?.ideas).toBe('1 idea')
  expect(one.decisions).toEqual([])
  expect(one.tiles.find(tile => tile.label === 'Waiting on you')?.value).toBe(
    boardView(board(), NOW).tiles.find(tile => tile.label === 'Waiting on you')?.value,
  )
  // A board without ideas, and one that is still loading.
  expect(boardView(board(), NOW).ideas).toEqual([])
  expect(boardView(null, NOW).ideas).toEqual([])
})

test('every further open pull request has its own block: ready lines, merge button, text, files and findings', () => {
  const second = { ...openPr, number: 8, title: 'Fix the guard', branch: 'fix/guard', headOid: 'def456' }
  const bot = { ...openPr, number: 9, title: 'Bump x', author: 'dependabot[bot]', branch: 'dependabot/x', headOid: 'bot999', hasConflicts: true }
  const look = { body: 'Bumps x.', additions: 2, deletions: 2, fileCount: 1, files: [{ path: 'package.json', additions: 2, deletions: 2 }] }
  const card = boardView(
    board({
      rows: [
        row({
          pr: openPr,
          ready: NOT_READY,
          pulls: [
            { pr: openPr, ready: NOT_READY, look: null, findings: [], mergeError: null },
            { pr: second, ready: READY, look: null, findings: ['Nothing blocking.'], mergeError: 'gh ended with code 1' },
            { pr: bot, ready: NOT_READY, look, findings: [], mergeError: null },
          ],
        }),
      ],
    }),
    NOW,
  ).cards[0]

  // The card itself still shows the first one.
  expect(card?.merge?.pr).toBe(7)
  expect(card?.otherPulls).toBe('2 more open: #8 ready to merge, #9 has conflicts')
  expect(card?.detail.pull?.title).toBe('#7 Phase 2: release')
  expect(card?.detail.morePulls).toEqual([
    {
      title: '#8 Fix the guard',
      summary: null,
      total: null,
      files: [],
      more: null,
      findings: ['Nothing blocking.'],
      ready: READY.parts.map(one => ({ state: one.state, text: `${one.name}: ${one.text}` })),
      merge: {
        repo: 'shared-config',
        pr: 8,
        headOid: 'def456',
        label: 'Merge',
        leads: true,
        confirm:
          'Merge shared-config #8 "Fix the guard" by alex, from branch fix/guard, into main (squash)? Ready to merge. Checks: pass. Review: no blocking findings. Changelog: entry present. Privacy: clean.',
      },
      mergeNote: 'Merge failed: gh ended with code 1',
    },
    {
      title: '#9 Bump x',
      summary: 'Bumps x.',
      total: '1 file changed, +2 -2 lines',
      files: [{ path: 'package.json', change: '+2 -2' }],
      more: null,
      findings: [],
      ready: NOT_READY.parts.map(one => ({ state: one.state, text: `${one.name}: ${one.text}` })),
      merge: null,
      mergeNote: '#9 has conflicts and cannot be merged yet.',
    },
  ])

  // One open pull request, or a row built without the list: nothing more to show.
  const single = boardView(board({ rows: [row({ pr: openPr, ready: READY, pulls: [{ pr: openPr, ready: READY, look: null, findings: [], mergeError: null }] })] }), NOW).cards[0]
  expect(single?.otherPulls).toBe(null)
  expect(single?.detail.morePulls).toEqual([])
  expect(boardView(board({ rows: [row({ pr: openPr })] }), NOW).cards[0]?.detail.morePulls).toEqual([])
  // One that is neither ready nor in conflict is "not ready".
  const waiting = boardView(
    board({ rows: [row({ pr: openPr, pulls: [{ pr: openPr, ready: READY, look: null, findings: [], mergeError: null }, { pr: second, ready: NOT_READY, look: null, findings: [], mergeError: null }] })] }),
    NOW,
  ).cards[0]
  expect(waiting?.otherPulls).toBe('1 more open: #8 not ready')
})

test('a lean board leaves the texts of the further pull requests out too', () => {
  const second = { ...openPr, number: 8, headOid: 'def456' }
  const look = { body: 'A long text.', additions: 1, deletions: 0, fileCount: 1, files: [{ path: 'a', additions: 1, deletions: 0 }] }
  const lean = boardView(
    board({ rows: [row({ pr: openPr, look, pulls: [{ pr: openPr, ready: READY, look, findings: [], mergeError: null }, { pr: second, ready: READY, look, findings: ['x'], mergeError: null }] })] }),
    NOW,
    1,
  ).cards[0]?.detail
  const LEFT_OUT = 'The text is left out: the board is too large for the page.'

  expect(lean?.pull?.summary).toBe(LEFT_OUT)
  expect(lean?.morePulls[0]).toMatchObject({ title: `#8 ${openPr.title}`, summary: LEFT_OUT, findings: ['x'] })
  expect(lean?.morePulls[0]?.merge?.pr).toBe(8)
  // A pull request without a text has none to leave out.
  const bare = boardView(
    board({ rows: [row({ pr: openPr, look: { ...look, body: '' } })] }),
    NOW,
    2,
  ).cards[0]?.detail
  expect(bare?.pull?.summary).toBe(null)
})

const decision = (part: Record<string, unknown> = {}) => ({
  id: 'd1',
  project: 'alpha',
  kind: 'plan' as const,
  question: 'Approve the plan for phase 2?',
  detail: 'Three tasks.',
  options: ['Approve', 'Change it'],
  askedAt: NOW - 180_000,
  answer: null,
  answeredAt: null,
  ...part,
})

test('open decisions are listed oldest first, with a plain label for their kind', () => {
  const view = boardView(
    board({
      decisions: [
        decision({ id: 'd3', kind: 'dependency', askedAt: NOW - 60_000, detail: null }),
        decision({ id: 'd2', answer: 'Approve', answeredAt: NOW }),
        decision(),
      ],
    }),
    NOW,
  )

  expect(view.decisions).toEqual([
    {
      id: 'd1',
      project: 'alpha',
      kind: 'Phase plan',
      question: 'Approve the plan for phase 2?',
      detail: 'Three tasks.',
      options: [
        { label: 'Approve', hint: null },
        { label: 'Change it', hint: null },
      ],
      age: 'asked 3 min ago',
    },
    {
      id: 'd3',
      project: 'alpha',
      kind: 'New dependency',
      question: 'Approve the plan for phase 2?',
      detail: null,
      options: [
        { label: 'Approve', hint: null },
        { label: 'Change it', hint: null },
      ],
      age: 'asked 60 s ago',
    },
  ])
})

test('each answer of a decision is shown with its hint, when it has one', () => {
  const view = boardView(
    board({
      decisions: [decision({ hints: ['It starts the first branch.', null] })],
    }),
    NOW,
  )
  // A decision stored with fewer hints than options, as an older version
  // could have left it, still draws.
  const short = boardView(board({ decisions: [decision({ hints: ['Only one'] })] }), NOW)

  expect(view.decisions[0]?.options).toEqual([
    { label: 'Approve', hint: 'It starts the first branch.' },
    { label: 'Change it', hint: null },
  ])
  expect(short.decisions[0]?.options[1]).toEqual({ label: 'Change it', hint: null })
})

test('the waiting tile counts the open questions and names them', () => {
  const both = boardView(board({ decisions: [decision(), decision({ id: 'd2' })] }), NOW)
  const onlyDecision = boardView(board({ waiting: [], decisions: [decision()] }), NOW)

  expect(both.tiles.find(one => one.label === 'Waiting on you')).toEqual({
    label: 'Waiting on you',
    value: '2',
    sub: '2 questions',
    tone: 'warn',
  })
  expect(onlyDecision.tiles.find(one => one.label === 'Waiting on you')?.sub).toBe('1 question')
})

test('the waiting tile counts every thing that waits, also several of one project', () => {
  const list = (id: string, project: string) => ({
    id, project, title: 't', postedAt: NOW, closedAt: null,
    steps: [{ kind: 'do' as const, text: 'x', state: 'current' as const }],
  })
  const value = board({
    waiting: ['shared-config'],
    checklists: [list('c1', 'shared-config'), list('c2', 'shared-config'), list('c3', 'other-repo')],
    decisions: [decision()],
  })

  // One question and three lists of steps: each thing that waits counts, as the list shows it.
  expect(tile(value, 'Waiting on you')).toMatchObject({
    value: '4',
    sub: '1 question, 3 lists of steps',
  })
  expect(tile(board({ waiting: [], checklists: [list('c1', 'other-repo')] }), 'Waiting on you')).toMatchObject({
    value: '1',
    sub: '1 list of steps',
    tone: 'warn',
  })
})

test('a card names its release, its plan note and the age of a reported status', () => {
  const card = boardView(
    board({
      rows: [
        row({
          visibility: 'PUBLIC',
          release: 'v1.0.3',
          note: 'The shared standard.',
          status: { state: 'working', text: 'phase 2: tests' },
          statusAt: NOW - 180_000,
        }),
      ],
    }),
    NOW,
  ).cards[0]

  expect(card?.meta).toBe('public, v1.0.3 out')
  expect(card?.badge).toEqual({ label: 'Working', tone: 'accent' })
  expect(card?.status).toBe('phase 2: tests')
  expect(card?.statusAge).toBe('reported 3 min ago')
  expect(card?.note).toBe('The shared standard.')
})

test('a badge is toned by what the state means', () => {
  const badgeOf = (state: Row['status']['state']) =>
    boardView(board({ rows: [row({ status: { state, text: 't' } })] }), NOW).cards[0]?.badge

  expect(badgeOf('you')).toEqual({ label: 'Your turn', tone: 'warn' })
  expect(badgeOf('working')).toEqual({ label: 'Working', tone: 'accent' })
  expect(badgeOf('idle')).toEqual({ label: 'Idle', tone: 'dim' })
  expect(badgeOf('error')).toEqual({ label: 'Problem', tone: 'bad' })
  expect(badgeOf('blocked')).toEqual({ label: 'Waits', tone: 'warn' })
})

test('a badge worked out from facts wins over what the status was called, and the queue text uses the same word', () => {
  // The status says working (a pull request is not ready yet), the facts say otherwise.
  const withBadge = (badge: NonNullable<Row['badge']>) =>
    board({ rows: [row({ status: { state: 'working', text: '#7 is not ready yet: review' }, badge })] })
  const badgeOf = (badge: NonNullable<Row['badge']>) => boardView(withBadge(badge), NOW).cards[0]?.badge

  expect(badgeOf('idle')).toEqual({ label: 'Idle', tone: 'dim' })
  expect(badgeOf('hold')).toEqual({ label: 'On hold', tone: 'dim' })
  expect(badgeOf('waiting')).toEqual({ label: 'Working, own run', tone: 'accent' })
  expect(badgeOf('you')).toEqual({ label: 'Your turn', tone: 'warn' })
  expect(badgeOf('working')).toEqual({ label: 'Working', tone: 'accent' })
  expect(badgeOf('checks')).toEqual({ label: 'Checks run', tone: 'accent' })
  expect(badgeOf('error')).toEqual({ label: 'Problem', tone: 'bad' })
  // The sentence on the card stays what it was.
  expect(boardView(withBadge('idle'), NOW).cards[0]?.status).toBe('#7 is not ready yet: review')
  expect(queueText(withBadge('idle'), NOW, false).split('\n')[1]?.endsWith('(idle)')).toBe(true)
  expect(queueText(withBadge('hold'), NOW, false).split('\n')[1]?.endsWith('(hold)')).toBe(true)
})

test('a project that waits for something else has a yellow badge, and its card says what it waits for', () => {
  const blocked = board({
    rows: [row({ status: { state: 'blocked', text: 'waits for standard 1.2.0' }, statusAt: NOW - 3 * 60_000, badge: 'blocked' })],
  })
  const card = boardView(blocked, NOW).cards[0]

  expect(card?.badge).toEqual({ label: 'Waits', tone: 'warn' })
  expect(card?.status).toBe('waits for standard 1.2.0')
  expect(card?.statusAge).toBe('reported 3 min ago')
  expect(queueText(blocked, NOW, false).split('\n')[1]?.endsWith('(blocked)')).toBe(true)
})

test('a project whose plan is complete has a green badge and is marked for the section at the end', () => {
  const finished = board({
    rows: [row({ status: { state: 'idle', text: 'plan complete' }, group: 'finished', badge: 'finished' })],
  })
  const card = boardView(finished, NOW).cards[0]

  expect(card?.badge).toEqual({ label: 'Plan complete', tone: 'good' })
  expect(card?.isFinished).toBe(true)
  expect(queueText(finished, NOW, false).split('\n')[1]?.endsWith('(finished)')).toBe(true)
  // In the finished group but with something to do (here a session at work):
  // it stays in the list with the others, and its card says nothing of it.
  const busy = boardView(board({ rows: [row({ group: 'finished', badge: 'working' })] }), NOW).cards[0]
  expect(busy?.badge).toEqual({ label: 'Working', tone: 'accent' })
  expect('isFinished' in (busy ?? {})).toBe(false)
  expect('isFinished' in (boardView(board(), NOW).cards[0] ?? {})).toBe(false)
})

test('a session that waits for its own run has a badge of its own, and the card says since when', () => {
  const card = boardView(
    board({
      rows: [
        row({
          status: { state: 'working', text: 'runs its tests (about 25 min)' },
          statusAt: NOW - 14 * 60_000,
          isWaiting: true,
        }),
      ],
    }),
    NOW,
  ).cards[0]

  expect(card?.badge).toEqual({ label: 'Working, own run', tone: 'accent' })
  expect(card?.status).toBe('runs its tests (about 25 min)')
  expect(card?.statusAge).toBe('waiting since 14 min ago')
})

test('a long status is kept whole, for the app to wrap', () => {
  const long = 'x'.repeat(120)
  const card = boardView(
    board({ rows: [row({ status: { state: 'working', text: long } })] }),
    NOW,
  ).cards[0]

  expect(card?.status).toBe(long)
  expect((card?.progress.length ?? 99) <= 40).toBe(true)
})

test('a plan error is carried on the view and the cards are still there', () => {
  const view = boardView(board({ error: 'plan.json is not valid JSON' }), NOW)

  expect(view.error).toBe('plan.json is not valid JSON')
  expect(view.cards.length).toBe(1)
})

test('sections appear only when they have something to say', () => {
  const quiet = boardView(board(), NOW).sections
  const busy = boardView(
    board({
      since: ['alpha: merged #5 Title'],
      notes: [{ text: 'check the server log', at: NOW - 60 * 60 * 1000 }],
      drift: ['alpha: phase/9-x'],
      warnings: ['alpha: more than 100 pull requests, older merged steps may show as planned'],
    }),
    NOW,
  ).sections

  expect(quiet).toEqual([])
  expect(busy).toEqual([
    { title: 'Since yesterday', items: ['alpha: merged #5 Title'], tone: 'plain' },
    { title: 'Notes', items: ['check the server log · 60 min ago'], tone: 'plain' },
    { title: 'Plan check', items: ['alpha: phase/9-x'], tone: 'warn' },
    {
      title: 'Warnings',
      items: ['alpha: more than 100 pull requests, older merged steps may show as planned'],
      tone: 'warn',
    },
  ])
})

test('the tokens of the week have a tile on the board, and each window its own week', () => {
  const value = board({
    rows: [row({ week: 'This week: out 2k · new in 3k · cached 50k.' })],
    week: { value: '10k', sub: 'cached 50k · last week 1k' },
  })

  expect(tile(value, 'Tokens this week')).toEqual({
    label: 'Tokens this week',
    value: '10k',
    sub: 'cached 50k · last week 1k',
    tone: 'plain',
  })
  expect(boardView(value, NOW).cards[0]?.detail.week).toBe('This week: out 2k · new in 3k · cached 50k.')

  // A board from before the count has neither.
  expect(tile(board(), 'Tokens this week')).toBe(undefined)
  expect(boardView(board(), NOW).cards[0]?.detail.week).toBe(null)
})

// The list "Needs you": every kind of thing that waits, in one place.
const question = (part: Record<string, unknown> = {}) => ({
  id: 'd1',
  project: 'shared-config',
  kind: 'plan' as const,
  question: 'Approve the plan?',
  detail: null,
  options: ['Yes', 'No'],
  askedAt: NOW - 10 * 60_000,
  answer: null,
  answeredAt: null,
  ...part,
})
const handWork = (part: Record<string, unknown> = {}) => ({
  id: 'c1',
  project: 'shared-config',
  title: 'Check the stick',
  steps: [
    { kind: 'do' as const, text: 'Plug the stick in.', state: 'done' as const },
    { kind: 'do' as const, text: 'Open the folder.', state: 'current' as const },
  ],
  postedAt: NOW - 30 * 60_000,
  closedAt: null,
  ...part,
})

test('the list "Needs you" holds questions, hand work, merges, releases and reported turns, each with where it opens', () => {
  const needs = needsOf(
    board({
      decisions: [question()],
      checklists: [handWork()],
      rows: [
        row({
          repo: 'shared-config',
          pr: openPr,
          ready: READY,
          pulls: [
            { pr: openPr, ready: READY, look: null, findings: [], mergeError: null },
            { pr: { ...openPr, number: 8, title: 'Bump x' }, ready: UNCHECKED, look: null, findings: [], mergeError: null },
            { pr: { ...openPr, number: 9, hasConflicts: true }, ready: READY, look: null, findings: [], mergeError: null },
            { pr: { ...openPr, number: 10 }, ready: NOT_READY, look: null, findings: [], mergeError: null },
          ],
          draft: { tagName: 'v1.1.0', checks: 'SUCCESS' },
        }),
        row({ repo: 'beta', status: { state: 'you', text: 'sign in on the stick' }, statusAt: NOW - 5 * 60_000 }),
        row({ repo: 'gamma', draft: { tagName: 'v0.1.0', checks: 'PENDING' } }),
      ],
    }),
    NOW,
  )

  expect(needs.map(one => `${one.kind}|${one.label}|${one.project}|${one.text}|${one.age}`)).toEqual([
    'steps|Your steps|shared-config|Check the stick · step 2 of 2|posted 30 min ago',
    'question|Phase plan|shared-config|Approve the plan?|asked 10 min ago',
    'turn|Your turn|beta|sign in on the stick|reported 5 min ago',
    'merge|Merge|shared-config|#7 Phase 2: release|null',
    'merge|Merge|shared-config|#8 Bump x (GitHub started no checks)|null',
    'publish|Publish|shared-config|Release v1.1.0|null',
  ])
  // A question opens at itself, everything else at its project's window.
  expect(needs[1]?.open).toEqual({ project: 'shared-config', decision: 'd1' })
  expect(needs[0]?.open).toEqual({ project: 'shared-config' })
  expect(needs.every(one => one.holds === null)).toBe(true)
})

test('what other projects wait behind comes first in "Needs you", and says how many wait', () => {
  const needs = needsOf(
    board({
      decisions: [
        question({ id: 'd1', project: 'beta', askedAt: NOW - 60 * 60_000 }),
        question({ id: 'd2', project: 'shared-config', question: 'Release it?', askedAt: NOW - 60_000 }),
        // A question about the setup belongs to no project and holds none up.
        question({ id: 'd3', project: 'Dashboard', question: 'Keep the look?', askedAt: NOW - 2 * 60_000 }),
      ],
      rows: [
        row({ repo: 'shared-config' }),
        row({ repo: 'beta', group: 'waiting', left: 1, workable: 0, waitsOn: 'shared-config: Release 1.1.0' }),
        row({ repo: 'gamma', group: 'waiting', left: 1, workable: 0, waitsOn: 'shared-config: Release 1.1.0' }),
      ],
    }),
    NOW,
  )

  expect(needs.map(one => one.open.decision)).toEqual(['d2', 'd1', 'd3'])
  expect(needs[0]?.holds).toBe('2 projects wait behind shared-config')
  expect(needs[1]?.holds).toBeNull()
  expect(needs[2]?.holds).toBeNull()
  // One waiting project reads in the singular.
  const one = needsOf(
    board({
      decisions: [question({ project: 'shared-config' })],
      rows: [
        row({ repo: 'shared-config' }),
        row({ repo: 'beta', group: 'waiting', left: 1, workable: 0, waitsOn: 'shared-config: Release 1.1.0' }),
      ],
    }),
    NOW,
  )
  expect(one[0]?.holds).toBe('1 project waits behind shared-config')
})

test('a project with other work left, or one on hold, does not count as waiting behind another', () => {
  const needs = needsOf(
    board({
      decisions: [question({ project: 'shared-config' })],
      rows: [
        row({ repo: 'shared-config' }),
        // Only a later step of it waits: it has two steps it can do now.
        row({ repo: 'beta', group: 'auto', left: 2, waitsOn: 'shared-config: Release 1.1.0' }),
        // Held by the user: the merge would not set it going.
        row({ repo: 'gamma', group: 'hold', left: 1, workable: 0, waitsOn: 'shared-config: Release 1.1.0' }),
      ],
    }),
    NOW,
  )

  expect(needs[0]?.holds).toBeNull()
})

test('a reported turn stands beside a merge, unless its words are that merge', () => {
  const pulls = [{ pr: openPr, ready: READY, look: null, findings: [], mergeError: null }]
  const turnOf = (text: string) =>
    needsOf(
      board({
        rows: [row({ repo: 'shared-config', pr: openPr, ready: READY, pulls, status: { state: 'you', text }, statusAt: NOW })],
      }),
      NOW,
    ).map(one => one.kind)

  // Other words than the merge: both wait, and the dated one comes first.
  expect(turnOf('sign in on the stick')).toEqual(['turn', 'merge'])
  expect(turnOf('ready to merge #7')).toEqual(['merge'])
  // Words that name a pull request with a merge row are that merge too.
  expect(turnOf('#7: GitHub started no checks, merge it by hand')).toEqual(['merge'])
  expect(turnOf('look at pull request 7 and merge it')).toEqual(['merge'])
  expect(turnOf('look at PR 7')).toEqual(['merge'])
  // Another number, or none, is not that merge.
  expect(turnOf('look at #12 first')).toEqual(['turn', 'merge'])
  expect(turnOf('#70 needs a sign-in')).toEqual(['turn', 'merge'])
  // A list of steps of the project explains its turn as a question does.
  const withSteps = needsOf(
    board({
      checklists: [handWork()],
      rows: [row({ repo: 'shared-config', status: { state: 'you', text: 'do the steps' }, statusAt: NOW })],
    }),
    NOW,
  )
  expect(withSteps.map(one => one.kind)).toEqual(['steps'])
})

test('an answered question is not in "Needs you", and a reported turn is left out when a question says it', () => {
  const needs = needsOf(
    board({
      decisions: [question({ answer: 'Yes', answeredAt: NOW })],
      rows: [row({ repo: 'shared-config', status: { state: 'you', text: 'answer the plan card' }, statusAt: NOW })],
    }),
    NOW,
  )
  // Only the reported turn is left, since the question is answered.
  expect(needs.map(one => one.kind)).toEqual(['turn'])

  const both = needsOf(
    board({
      decisions: [question()],
      rows: [row({ repo: 'shared-config', status: { state: 'you', text: 'answer the plan card' }, statusAt: NOW })],
    }),
    NOW,
  )
  expect(both.map(one => one.kind)).toEqual(['question'])
  expect(needsOf(board(), NOW)).toEqual([])
})

test('the tile "Waiting on you" counts exactly what the list shows, by kind', () => {
  const value = board({
    decisions: [question(), question({ id: 'd2' })],
    checklists: [handWork()],
    rows: [row({ repo: 'shared-config', pr: openPr, ready: READY, pulls: [{ pr: openPr, ready: READY, look: null, findings: [], mergeError: null }] })],
  })
  const view = boardView(value, NOW)
  const tile = view.tiles.find(one => one.label === 'Waiting on you')

  expect(view.needs).toHaveLength(4)
  expect(tile).toEqual({ label: 'Waiting on you', value: '4', sub: '2 questions, 1 list of steps, 1 merge', tone: 'warn' })
  expect(boardView(board(), NOW).tiles.find(one => one.label === 'Waiting on you')).toEqual({
    label: 'Waiting on you',
    value: '0',
    sub: 'nothing',
    tone: 'plain',
  })
})

// --- "Needs you" shows only what the user can do now ------------------------

const RUN_WORK = handWork({
  steps: [
    { kind: 'command' as const, text: 'Run the setup.', command: 'npm run setup', state: 'current' as const },
    { kind: 'do' as const, text: 'Open the folder.', state: 'waiting' as const },
  ],
})
const FIXING_WORK = handWork({
  steps: [
    {
      kind: 'command' as const,
      text: 'Run the setup.',
      command: 'npm run setup',
      state: 'current' as const,
      fixing: { text: 'The setup script is broken.', at: NOW - 5 * 60_000 },
    },
    { kind: 'do' as const, text: 'Open the folder.', state: 'waiting' as const },
  ],
})
const waitingTile = (view: ReturnType<typeof boardView>) => view.tiles.find(one => one.label === 'Waiting on you')

test('a list whose step the orchestrator runs leaves "Needs you" and the count, and its card says it runs', () => {
  const view = boardView(board({ rows: [row({ status: { state: 'idle', text: '' } })], checklists: [RUN_WORK], running: ['c1:1'] }), NOW)

  expect(view.needs).toEqual([])
  expect(waitingTile(view)).toMatchObject({ value: '0', sub: 'nothing' })
  expect(view.held).toEqual([])
  expect(view.steps[0]?.steps[0]?.isRunning).toBe(true)
  expect(windowOf(view, 'shared-config')?.now.count).toBe(0)
  expect(windowOf(view, 'shared-config')?.now.waits[0]).toMatchObject({ key: 'steps:c1', label: 'Running' })
  // The run of a step that is no longer in front does not take it away.
  expect(boardView(board({ checklists: [RUN_WORK], running: ['c1:2'] }), NOW).needs.map(one => one.kind)).toContain('steps')
})

test('a list whose step is being fixed shows as a grey line with the reason, never counted, and its Run is off', () => {
  const view = boardView(board({ rows: [row({ status: { state: 'idle', text: '' } })], checklists: [FIXING_WORK] }), NOW)

  expect(view.needs).toEqual([])
  expect(waitingTile(view)).toMatchObject({ value: '0' })
  expect(view.held).toEqual([
    {
      key: 'fixing:c1',
      label: 'Being fixed',
      project: 'shared-config',
      text: 'Check the stick · step 1 of 2: The setup script is broken.',
      age: 'marked 5 min ago',
      open: { project: 'shared-config', at: 'steps:c1' },
    },
  ])
  expect(view.steps[0]?.steps[0]?.fixing).toBe('The setup script is broken.')
  expect(view.steps[0]?.steps[1]?.fixing).toBe(null)
  expect(windowOf(view, 'shared-config')?.now.count).toBe(0)
  expect(windowOf(view, 'shared-config')?.now.waits[0]).toMatchObject({ key: 'steps:c1', label: 'Being fixed' })
})

// --- phase 8, part E: the alerts line of the page ---------------------------

const alertAt = (part: Partial<AlertState> = {}): AlertState => ({
  at: NOW - 240_000,
  title: 'Decision needed',
  way: 'push',
  push: null,
  ...part,
})

test('the alerts line says that none has gone out since the dashboard started', () => {
  expect(boardView(board(), NOW).alerts).toEqual({
    text: 'No alert has gone out since the dashboard started.',
    tone: 'dim',
  })
  expect(boardView(board({ alert: null }), NOW).alerts.text).toBe(
    'No alert has gone out since the dashboard started.',
  )
})

test('the alerts line names the last alert, its age and that the app confirmed the push', () => {
  expect(boardView(board({ alert: alertAt() }), NOW).alerts).toEqual({
    text: 'Last alert: "Decision needed", 4 min ago, sent as a push; the app confirmed it.',
    tone: 'dim',
  })
})

test('for a test alert the foot also says what the app answered, and for any other alert it does not', () => {
  const answer = 'Mobile push requested.'
  const test = alertAt({ title: 'Test alert', way: 'none', push: 'the app did not confirm it', answer, isTest: true })

  expect(boardView(board({ alert: test }), NOW).alerts.text).toBe(
    'Last alert: "Test alert", 4 min ago, not sent to your phone: the app did not confirm it. The app answered: "Mobile push requested."',
  )
  expect(boardView(board({ alert: { ...test, way: 'push', push: null } }), NOW).alerts.text).toBe(
    'Last alert: "Test alert", 4 min ago, sent as a push; the app confirmed it. The app answered: "Mobile push requested."',
  )
  const other = alertAt({ title: 'Test alert', way: 'none', push: 'the app did not confirm it', answer })
  expect(boardView(board({ alert: other }), NOW).alerts.text).toBe(
    'Last alert: "Test alert", 4 min ago, not sent to your phone: the app did not confirm it.',
  )
})

test('an alert whose push was not sent is a warning that says why', () => {
  const state = alertAt({ way: 'none', push: 'the app showed it on this PC only', title: 'Your steps' })

  expect(boardView(board({ alert: state }), NOW).alerts).toEqual({
    text: 'Last alert: "Your steps", 4 min ago, not sent to your phone: the app showed it on this PC only.',
    tone: 'warn',
  })
})

// The user watches the page inside the app, so this is the usual case and
// must not look like a fault.
test('an alert the app did not push because the user was at it is said plainly, in the dim tone', () => {
  const state = alertAt({ way: 'present', push: 'you were at the app', title: 'Your steps' })

  expect(boardView(board({ alert: state }), NOW).alerts).toEqual({
    text: 'Last alert: "Your steps", 4 min ago, not pushed: you were at the app.',
    tone: 'dim',
  })
  const test = alertAt({ way: 'present', push: 'you were at the app', title: 'Test alert', isTest: true })
  expect(boardView(board({ alert: test }), NOW).alerts).toEqual({
    text: 'Last alert: "Test alert", 4 min ago, not pushed: the app sends no push while you are at it. To test your phone, ask the orchestrator for a test push while you are away from the app.',
    tone: 'dim',
  })
})

test('a missing reason is said as such, never left blank', () => {
  const state = alertAt({ way: 'none', push: null })

  expect(boardView(board({ alert: state }), NOW).alerts.text).toBe(
    'Last alert: "Decision needed", 4 min ago, not sent to your phone: not said why.',
  )
})

test('while a test alert was taken less than 30 seconds ago, the foot is told how long the next one waits', () => {
  const sent = alertAt({ at: NOW - 10_000, title: 'Test alert' })
  const alerts = boardView(board({ alert: sent, testAlertAt: NOW - 10_000 }), NOW).alerts

  expect(alerts).toEqual({
    text: 'Last alert: "Test alert", 10 s ago, sent as a push; the app confirmed it.',
    tone: 'dim',
    testWaitMs: 20_000,
  })
  // Once the 30 seconds are over, or without a test alert, nothing waits.
  expect('testWaitMs' in boardView(board({ alert: sent, testAlertAt: NOW - 30_000 }), NOW).alerts).toBe(false)
  expect('testWaitMs' in boardView(board({ testAlertAt: null }), NOW).alerts).toBe(false)
})

// The window's views: what each of its four tabs and its head show.
const viewsOf = (value: Dashboard, repo = 'shared-config', lean: 0 | 1 | 2 = 0) =>
  boardView(value, NOW, lean).cards.find(card => card.repo === repo)?.detail.views
const IDEA = {
  id: 'i1',
  project: 'shared-config',
  kind: 'idea' as const,
  title: 'A dry run',
  text: 'Try it first.',
  askedAt: NOW - 60_000,
  state: 'open' as const,
  answeredAt: null,
}

test("the window's head says where the plan stands, under its track", () => {
  const min = 60_000
  const value = board({
    rows: [
      row({
        repo: 'beta-tool',
        release: 'v1.0.0',
        status: { state: 'working', text: 'Writing the checks.' },
        statusAt: NOW - 12 * min,
        steps: [
          { name: 'Phase 1: setup', state: 'done', pr: 1 },
          { name: 'Phase 2: checks', state: 'active', pr: 2 },
          { name: 'Phase 3: release', state: 'planned', pr: null },
        ],
        merged: 1,
        total: 3,
        left: 2,
      }),
      row({
        repo: 'gamma',
        group: 'waiting',
        left: 1,
        workable: 0,
        waitsOn: 'beta-tool: Phase 2: checks',
        steps: [{ name: 'Adopt', state: 'planned', pr: null, waits: 'beta-tool: Phase 2: checks' }],
        merged: 0,
        total: 1,
      }),
      row({
        repo: 'omega',
        group: 'finished',
        left: 0,
        workable: 0,
        steps: [
          { name: 'Phase 1', state: 'done', pr: 3 },
          { name: 'Phase 2', state: 'done', pr: 4 },
        ],
        merged: 2,
        total: 2,
      }),
      row({
        repo: 'delta',
        priority: 'hold',
        group: 'hold',
        left: 2,
        steps: [
          { name: 'Phase 1', state: 'planned', pr: null },
          { name: 'Phase 2', state: 'planned', pr: null },
        ],
        merged: 0,
        total: 2,
      }),
    ],
    holds: { all: null, projects: { delta: { at: NOW - 5 * min, wasWorking: false } } },
  })

  // Name, visibility, status and its age are the card's own; the head adds only the caption.
  expect(viewsOf(value, 'beta-tool')?.head).toEqual({ caption: 'Phase 2: checks, step 2 of 3' })
  // Blocked by another project's step: the caption says that instead.
  expect(viewsOf(value, 'gamma')?.head.caption).toBe('Waits for beta-tool: Phase 2: checks, 0 of 1 merged')
  expect(viewsOf(value, 'omega')?.head.caption).toBe('Plan complete, 2 of 2 merged')
  // Nothing in work yet: the next step, and the user's hold with its age.
  expect(viewsOf(value, 'delta')?.head.caption).toBe('Next: Phase 1, step 1 of 2, on hold since 5 min ago')
  expect(viewsOf(board({ rows: [row({ steps: [], merged: 0, total: 0 })] }))?.head.caption).toBe('No plan steps yet')
})

test('the plan view starts with the facts the head no longer spells out: merged, left, and what a step waits for', () => {
  const value = board({
    rows: [
      row({ repo: 'alpha' }),
      row({ repo: 'beta', left: 2, waitsOn: 'alpha: Phase 2' }),
      row({ repo: 'gamma', group: 'waiting', left: 1, workable: 0, waitsOn: 'alpha: Phase 2' }),
      row({ repo: 'delta', priority: 'hold', group: 'hold', left: 4 }),
      row({ repo: 'omega', group: 'finished', left: 0, workable: 0, merged: 4, total: 4 }),
    ],
    holds: { all: null, projects: { delta: { at: NOW - 12 * 60_000, wasWorking: false } } },
  })
  const facts = ['alpha', 'beta', 'gamma', 'delta', 'omega'].map(repo => viewsOf(value, repo)?.plan.facts)

  expect(facts).toEqual([
    '1 of 4 merged, 3 steps left',
    '1 of 4 merged, 2 steps left, a step waits for alpha: Phase 2',
    '1 of 4 merged, 1 step left, waits for alpha: Phase 2',
    '1 of 4 merged, 4 steps left, on hold (12 min ago)',
    '4 of 4 merged, plan complete',
  ])
})

test('"Now" counts what waits for the user in this project, "Requests" its open requests and ideas', () => {
  const pull = { pr: openPr, ready: READY, look: null, findings: [], mergeError: null }
  const value = board({
    rows: [
      row({ pr: openPr, ready: READY, pulls: [pull], draft: { tagName: 'v1.1.0', checks: 'SUCCESS' } }),
      row({ repo: 'other' }),
    ],
    decisions: [
      question(),
      question({ id: 'd2', project: 'other' }),
      question({ id: 'd3', answer: 'Yes', answeredAt: NOW }),
    ],
    checklists: [handWork()],
    requests: [REQUEST, { ...REQUEST, id: 'r2', state: 'built' as const }, { ...REQUEST, id: 'r3', state: 'plan' as const }],
    ideas: [IDEA],
  })
  const views = viewsOf(value)

  // A question, a list of steps, a pull request to merge and a release to publish.
  expect(views?.now.count).toBe(4)
  // Two open requests and one idea; a built request does not count.
  expect(views?.requests.count).toBe(3)
  // Several things wait: all start closed.
  expect(views?.now.openFirst).toBe(null)
  // One thing alone waits: it is open from the start.
  expect(viewsOf(value, 'other')?.now.count).toBe(1)
  expect(viewsOf(value, 'other')?.now.openFirst).toBe('question:d2')
  const quiet = viewsOf(board())
  expect([quiet?.now.count, quiet?.requests.count, quiet?.now.openFirst]).toEqual([0, 0, null])
})

test('what waits in the window is one row each, oldest first; a list of steps is named by its title and step number, never its step text', () => {
  const list = handWork({
    steps: [
      { kind: 'do', text: 'Plug the stick in.', state: 'done' },
      { kind: 'do', text: 'Skip me.', state: 'skipped' },
      { kind: 'command', text: 'List the folder on the stick', command: 'dir E:', state: 'current' },
      { kind: 'check', text: 'Three files?', state: 'waiting' },
      { kind: 'do', text: 'Unplug it.', state: 'waiting' },
    ],
  })
  const views = viewsOf(board({ checklists: [list], decisions: [question({ askedAt: NOW - 5 * 60_000 })] }))

  expect(views?.now.waits).toEqual([
    {
      key: 'steps:c1',
      kind: 'steps',
      label: 'Your steps',
      text: 'Check the stick · step 3 of 5',
      age: 'posted 30 min ago',
      checklist: 'c1',
      chainTitle: null,
      chain: null,
    },
    {
      key: 'question:d1',
      kind: 'question',
      label: 'Phase plan',
      text: 'Approve the plan?',
      age: 'asked 5 min ago',
      decision: 'd1',
    },
  ])
  const one = viewsOf(board({ checklists: [handWork()] }))
  expect(one?.now.openFirst).toBe('steps:c1')
  expect(one?.now.waits[0]).toMatchObject({ text: 'Check the stick · step 2 of 2' })
})

test('a pull request in "Now" is one block: its ready parts on one line, with what it waits for first', () => {
  const blockOf = (ready: Ready) =>
    viewsOf(board({ rows: [row({ pr: openPr, ready, pulls: [{ pr: openPr, ready, look: null, findings: [], mergeError: null }] })] }))
      ?.now.pulls[0]

  expect(blockOf(READY)).toEqual({
    key: 'shared-config#7',
    // Its title, button and texts are those of `detail.pull`.
    source: 0,
    isReady: true,
    leads: true,
    ready: [
      { state: 'ok', mark: '✓', text: 'checks: pass' },
      { state: 'ok', mark: '✓', text: 'review: no blocking findings' },
      { state: 'ok', mark: '✓', text: 'changelog: entry present' },
      { state: 'ok', mark: '✓', text: 'privacy: clean' },
    ],
    findingsShown: 0,
    allFindings: null,
  })
  expect(blockOf(WAITING)?.ready.map(one => `${one.mark} ${one.text}`)).toEqual([
    '– waits for the stick check',
    '✓ checks: pass',
    '✓ review: no blocking findings',
    '✓ changelog: entry present',
    '✓ privacy: clean',
  ])
  expect(blockOf(WAITING)?.isReady).toBe(false)
  expect(blockOf(NOT_READY)?.ready.map(one => one.mark)).toEqual(['✓', '–', '✓', '✗'])
})

test('the review findings show the first three; the others wait behind one click, and none is lost', () => {
  const findings = ['one', 'two', 'three', 'four', 'five']
  const second = {
    pr: { ...openPr, number: 8, title: 'Bump x', headOid: 'def456' },
    ready: NOT_READY,
    look: null,
    findings: ['only'],
    mergeError: 'HTTP 409',
  }
  const card = boardView(
    board({
      rows: [row({ pr: openPr, ready: READY, findings, pulls: [{ pr: openPr, ready: READY, look: null, findings, mergeError: null }, second] })],
    }),
    NOW,
  ).cards[0]
  const pulls = card?.detail.views.now.pulls

  expect(pulls?.[0]).toMatchObject({ source: 0, findingsShown: 3, allFindings: 'All 5 findings' })
  // The whole list stays where the page finds it.
  expect(card?.detail.pull?.findings).toEqual(findings)
  expect(pulls?.[1]).toMatchObject({ key: 'shared-config#8', source: 1, isReady: false, findingsShown: 1, allFindings: null })
  expect(card?.detail.morePulls[0]).toMatchObject({ title: '#8 Bump x', findings: ['only'], mergeNote: 'Merge failed: HTTP 409' })
})

test('a drafted release is a block of its own in "Now"; a click that failed stays in view', () => {
  expect(viewsOf(board({ rows: [row({ draft: { tagName: 'v1.1.0', checks: 'SUCCESS' } })] }))?.now.release).toEqual({
    title: 'Release v1.1.0',
    canPublish: true,
    note: null,
    publishNote: null,
  })
  expect(
    viewsOf(board({ rows: [row({ draft: { tagName: 'v1.1.0', checks: 'PENDING' }, publishError: 'HTTP 422' })] }))?.now.release,
  ).toEqual({
    title: 'Release v1.1.0',
    canPublish: false,
    note: 'Release v1.1.0 is drafted; its checks are still running.',
    publishNote: 'Publish failed: HTTP 422',
  })
  // Without a draft or an open pull request, what failed still shows.
  expect(viewsOf(board({ rows: [row({ publishError: 'HTTP 422', mergeError: 'HTTP 405' })] }))?.now).toMatchObject({
    release: null,
    pulls: [],
    problems: ['Merge failed: HTTP 405', 'Publish failed: HTTP 422'],
  })
})

test('with nothing waiting and no pull request open, "Now" says so and names what was finished last', () => {
  const history = [
    { at: NOW - 2 * 3_600_000, kind: 'step' as const, text: 'Wrote the tests' },
    { at: NOW - 5 * 3_600_000, kind: 'merge' as const, text: 'Merged #7' },
  ]
  const views = viewsOf(
    board({
      rows: [row({ history })],
      sessions: { at: NOW - 3 * 60_000, sessions: [{ project: 'shared-config', title: 'x', state: 'running', lastActivityAt: null }] },
    }),
  )

  expect(views?.now.empty).toEqual({
    text: 'Nothing waits for you in this project, and no pull request is open.',
    last: { kind: 'Step', text: 'Wrote the tests', age: '2 h ago' },
  })
  // The session line moves from the head to here.
  expect(views?.now.session).toBe('Session running · read 3 min ago')
  expect(viewsOf(board())?.now.empty?.last).toBe(null)
  expect(viewsOf(board())?.now.session).toBe(null)
  // A pull request open, or a question: no such sentence.
  expect(viewsOf(board({ rows: [row({ pr: openPr })] }))?.now.empty).toBe(null)
  expect(viewsOf(board({ decisions: [question()] }))?.now.empty).toBe(null)
})

test('"Now" never says nothing waits beside a release to publish or a click that failed', () => {
  const emptyWith = (part: Partial<Row>) => viewsOf(board({ rows: [row(part)] }))?.now.empty ?? null

  // A release that can be published waits for the user.
  expect(emptyWith({ draft: { tagName: 'v1.1.0', checks: 'SUCCESS' } })).toBe(null)
  // A failed publish or merge is something to read first.
  expect(emptyWith({ draft: { tagName: 'v1.1.0', checks: 'PENDING' }, publishError: 'HTTP 422' })).toBe(null)
  expect(emptyWith({ publishError: 'HTTP 422' })).toBe(null)
  expect(emptyWith({ mergeError: 'HTTP 405' })).toBe(null)
  // A draft whose checks still run asks nothing of the user: the sentence holds beside its note.
  expect(emptyWith({ draft: { tagName: 'v1.1.0', checks: 'PENDING' } })?.text).toBe(
    'Nothing waits for you in this project, and no pull request is open.',
  )
})

test('the plan view has one line per step: its state in words, how long it took and its rounds, the tokens apart', () => {
  const value = board({
    rows: [
      row({
        note: 'Ships after alpha.',
        steps: [
          {
            name: 'Phase 1: setup',
            state: 'done',
            pr: 1,
            stats: ['took 2 d 4 h', 'pull request open 5 h', 'waited for you 1 h', '2 review rounds', 'out 12M · new in 75M · cached 1.2B'],
          },
          {
            name: 'Phase 2: checks',
            state: 'active',
            pr: 2,
            detail: 'Adds the checks.',
            stats: ['3 h so far', 'pull request open 1 h', '1 review round'],
          },
          { name: 'Adopt', state: 'planned', pr: null, waits: 'alpha: Phase 2' },
          { name: 'Seal feature', state: 'planned', pr: null },
        ],
        planExtras: [
          { name: 'Later idea', text: 'A web view.' },
          { name: 'Risks', text: 'None.' },
        ],
      }),
    ],
  })
  const plan = viewsOf(value)?.plan

  expect(plan).toEqual({
    note: 'Ships after alpha.',
    facts: '1 of 4 merged, 3 steps left',
    lines: [
      {
        key: 'Phase 1: setup',
        state: 'done',
        name: 'Phase 1: setup',
        words: 'merged',
        took: '2 d 4 h',
        rounds: '2 review rounds',
        more: ['pull request open 5 h', 'waited for you 1 h'],
        tokens: 'out 12M · new in 75M · cached 1.2B',
        hasText: false,
      },
      {
        key: 'Phase 2: checks',
        state: 'active',
        name: 'Phase 2: checks',
        words: 'in progress or in review, #2',
        took: '3 h so far',
        rounds: '1 review round',
        more: ['pull request open 1 h'],
        tokens: null,
        hasText: true,
      },
      { key: 'Adopt', state: 'waiting', name: 'Adopt', words: 'waits for alpha: Phase 2', took: null, rounds: null, more: [], tokens: null, hasText: false },
      { key: 'Seal feature', state: 'planned', name: 'Seal feature', words: 'planned', took: null, rounds: null, more: [], tokens: null, hasText: false },
    ],
    // The step in work is open from the start.
    openFirst: 'Phase 2: checks',
    extras: 'Also in the plan text: Later idea, Risks',
    empty: null,
  })
  // No token figure stands in what a line shows.
  for (const line of plan?.lines ?? []) {
    expect(JSON.stringify([line.name, line.words, line.took, line.rounds, line.more]).includes('cached')).toBe(false)
  }
  // A lean board left the plan text out: there is nothing to open.
  expect(viewsOf(value, 'shared-config', 2)?.plan.lines[1]?.hasText).toBe(false)
  expect(viewsOf(value, 'shared-config', 2)?.plan.extras).toBe(null)
  expect(viewsOf(board({ rows: [row({ steps: [], merged: 0, total: 0 })] }))?.plan).toMatchObject({
    lines: [],
    openFirst: null,
    empty: 'This project has no plan steps yet.',
  })
})

test("the history view starts with one line on this week; its entries carry only their figures, in the order of the window's history", () => {
  const hour = 3_600_000
  const history = [
    { at: NOW - 60_000, kind: 'step' as const, text: 'Wrote the tests', detail: 'Added 12 tests.' },
    { at: NOW - 3 * hour, kind: 'merge' as const, text: 'Merged #7' },
    { at: NOW - 4 * hour, kind: 'step' as const, text: 'Planned it' },
  ]
  const card = boardView(
    board({
      rows: [
        row({
          history,
          historyStats: [['took 40 min', 'out 100 · new in 10 · cached 1k'], [], []],
          weekNumbers: { steps: 3, worked: '5 h 20 min', waited: '1 h', out: '1.2M' },
          totals: { tokens: 'out 18M · new in 104M · cached 2.7B', since: '24 d 3 h' },
          week: 'This week: out 1.2M · new in 3M · cached 40M.',
          hasOlder: true,
          seenAt: NOW - 30 * 60_000,
        }),
      ],
    }),
    NOW,
  ).cards[0]

  expect(card?.detail.views.history).toEqual({
    week: 'This week: 3 steps finished, worked 5 h 20 min, waited for you 1 h, 1.2M tokens out.',
    allTime: [
      'Counted for 24 d 3 h: out 18M · new in 104M · cached 2.7B.',
      'This week: out 1.2M · new in 3M · cached 40M.',
    ],
    lines: [
      { took: '40 min', tokens: 'out 100 · new in 10 · cached 1k', hasAccount: true },
      { took: null, tokens: null, hasAccount: false },
      { took: null, tokens: null, hasAccount: false },
    ],
    hasOlder: true,
    empty: null,
  })
  // What each line says, and when, is in the window's history, line for line.
  expect(card?.detail.history.map(line => [line.kind, line.text, line.isNew])).toEqual([
    ['Step', 'Wrote the tests', true],
    ['Merge', 'Merged #7', false],
    ['Step', 'Planned it', false],
  ])
  expect(viewsOf(board({ rows: [row({ weekNumbers: { steps: 1, worked: null, waited: null, out: null } })] }))?.history.week).toBe(
    'This week: 1 step finished.',
  )
  expect(viewsOf(board())?.history).toMatchObject({
    week: 'Nothing counted this week yet.',
    allTime: [],
    lines: [],
    hasOlder: false,
    empty: 'Nothing recorded yet.',
  })
})

test('the requests view names the open requests and the ideas by id, and folds the built and dropped ones into one line', () => {
  const value = board({
    requests: [
      REQUEST,
      { ...REQUEST, id: 'r2', state: 'built' as const, askedAt: NOW - 120_000, note: 'Phase 8.' },
      { ...REQUEST, id: 'r3', state: 'dropped' as const, askedAt: NOW - 60_000 },
      { ...REQUEST, id: 'r4', state: 'built' as const, askedAt: NOW - 30_000 },
      { ...REQUEST, id: 'r5', state: 'plan' as const, askedAt: NOW - 20_000 },
    ],
    ideas: [IDEA],
  })
  const card = boardView(value, NOW).cards[0]
  const requests = card?.detail.views.requests

  // Ids into `detail.requests` and `detail.ideas`, which hold the texts.
  expect(requests).toEqual({
    count: 3,
    open: ['r5', 'r1'],
    closed: ['r4', 'r3', 'r2'],
    closedWords: '2 built, 1 dropped',
    ideas: ['i1'],
    ideasWords: '1 idea from its session',
    empty: null,
  })
  expect(card?.detail.requests.map(one => one.id)).toEqual(['r5', 'r4', 'r3', 'r2', 'r1'])
  expect(card?.detail.ideas.map(one => one.id)).toEqual(['i1'])
  expect(viewsOf(board())?.requests).toEqual({
    count: 0,
    open: [],
    closed: [],
    closedWords: null,
    ideas: [],
    ideasWords: null,
    empty: 'No request yet. Ask for one above.',
  })
})

test('the views stand beside every field the window read before, so an older page still works', () => {
  const detail = boardView(board(), NOW).cards[0]?.detail

  expect(Object.keys(detail ?? {}).sort()).toEqual([
    'hasOlder',
    'history',
    'ideas',
    'morePulls',
    'planExtras',
    'planIntro',
    'pull',
    'requests',
    'summary',
    'totals',
    'track',
    'views',
    'week',
  ])
  expect(Object.keys(detail?.views ?? {})).toEqual(['head', 'now', 'plan', 'history', 'requests'])
})

test('the views copy no long text, so a busy board grows by them only a little', () => {
  // A busy day: seven projects with long plan texts, long accounts, long
  // pull request texts, many findings, requests and ideas.
  const long = (word: string, count: number) => `${word} `.repeat(count)
  const look = { body: long('body', 800), additions: 1, deletions: 0, fileCount: 30, files: Array.from({ length: 30 }, (_, index) => ({ path: `src/f${index}.py`, additions: 1, deletions: 0 })) }
  const findings = Array.from({ length: 8 }, (_, index) => `Finding ${index}: ${long('why', 40)}`)
  const rows = Array.from({ length: 7 }, (_, index) =>
    row({
      repo: `repo-${index}`,
      steps: Array.from({ length: 6 }, (__, step) => ({
        name: `Phase ${step}: part`,
        state: step < 2 ? ('done' as const) : step === 2 ? ('active' as const) : ('planned' as const),
        pr: step < 3 ? step + 1 : null,
        detail: long('plan', 500),
        stats: step < 3 ? ['took 1 d 2 h', 'pull request open 3 h', 'waited for you 1 h', '2 review rounds', 'out 1M · new in 4M · cached 90M'] : [],
      })),
      planIntro: long('intro', 200),
      summary: long('summary', 60),
      history: Array.from({ length: 25 }, (__, line) => ({ at: NOW - line * 60_000, kind: 'step' as const, text: `Step line ${line} ${long('did', 10)}`, detail: long('account', 200) })),
      historyStats: Array.from({ length: 25 }, () => ['took 40 min', 'out 100k · new in 1M · cached 30M']),
      pr: openPr,
      ready: READY,
      look,
      findings,
      pulls: [{ pr: openPr, ready: READY, look, findings, mergeError: null }],
    }),
  )
  const value = board({
    rows,
    requests: rows.flatMap(one =>
      Array.from({ length: 8 }, (_, index) => ({ ...REQUEST, id: `r${index}`, project: one.repo, text: long('wish', 80), state: index < 4 ? ('saved' as const) : ('built' as const) })),
    ),
    ideas: rows.flatMap(one => Array.from({ length: 3 }, (_, index) => ({ ...IDEA, id: `${one.repo}-i${index}`, project: one.repo, text: long('idea', 80) }))),
    decisions: rows.map(one => question({ id: `q-${one.repo}`, project: one.repo, detail: long('detail', 60) })),
  })
  const fitted = fitBoard(value, NOW, false)
  const parsed = JSON.parse(fitted.body)
  for (const card of parsed.cards) delete card.detail.views
  const without = JSON.stringify(parsed).length

  expect(fitted.level).toBe(0)
  // The views carry short lines and ids only: about 6 % of such a board.
  // A copy of the plan texts would add about a fifth, of the accounts more
  // than half: either fails here.
  expect(fitted.body.length / without).toBeLessThan(1.15)
})

test('a plan whose final check is done reads "Plan verified" in words alone, and goes to the section at the end', () => {
  const steps = [
    { name: 'Phase 1', state: 'done' as const, pr: 3 },
    { name: 'Final check', state: 'done' as const, pr: 4 },
  ]
  const verified = board({
    rows: [
      row({
        repo: 'omega',
        status: { state: 'idle', text: 'plan complete' },
        group: 'finished',
        left: 0,
        workable: 0,
        badge: 'verified',
        isVerified: true,
        steps,
        merged: 2,
        total: 2,
      }),
    ],
  })
  const card = boardView(verified, NOW).cards[0]

  expect(card?.badge).toEqual({ label: 'Plan verified', tone: 'good' })
  expect(card?.isFinished).toBe(true)
  // The final check is a block on the track like any step.
  expect(card?.segments.length).toBe(2)
  expect(viewsOf(verified, 'omega')?.head.caption).toBe('Plan verified, 2 of 2 merged')
  expect(viewsOf(verified, 'omega')?.plan.facts).toBe('2 of 2 merged, plan verified')
  expect(queueText(verified, NOW, false).split('\n')[1]).toBe('1. omega: plan verified (verified)')
  // Only the final check left: the plan is complete, as it was before.
  const complete = board({
    rows: [
      row({
        repo: 'omega',
        status: { state: 'idle', text: 'next: Final check' },
        group: 'finished',
        left: 0,
        workable: 0,
        badge: 'finished',
        steps: [steps[0] as Row['steps'][number], { name: 'Final check', state: 'planned', pr: null }],
        merged: 1,
        total: 2,
      }),
    ],
  })
  expect(boardView(complete, NOW).cards[0]?.badge).toEqual({ label: 'Plan complete', tone: 'good' })
  expect(viewsOf(complete, 'omega')?.head.caption).toBe('Plan complete, 1 of 2 merged')
  expect(queueText(complete, NOW, false).split('\n')[1]).toBe('1. omega: plan complete (finished)')
})

const UNREAD = row({
  neverRead: true,
  steps: [],
  merged: 0,
  total: 0,
  left: 0,
  workable: 0,
  visibility: 'UNKNOWN',
  status: { state: 'idle', text: 'not read yet' },
  badge: 'unread',
})

test('a project that was not read yet shows no counts, on its card, its window, the tiles and the queue', () => {
  const shown = board({ rows: [UNREAD], merged: 0, total: 0, waiting: [] })
  const view = boardView(shown, NOW)
  const card = view.cards[0]

  expect(card?.badge).toEqual({ label: 'Not read yet', tone: 'dim' })
  expect(card).toMatchObject({ status: 'not read yet', progress: 'steps not read yet', left: null, waits: null, segments: [] })
  expect(card?.detail.views.plan).toMatchObject({ facts: 'steps not read yet', empty: 'The steps were not read from GitHub yet.' })
  expect(card?.detail.views.head.caption).toBe('Steps not read yet')
  const tile = (label: string) => view.tiles.find(one => one.label === label)
  expect(tile('Steps merged')).toMatchObject({ value: 'n/a', sub: 'not read yet' })
  expect(tile('Public repos')).toMatchObject({ value: 'n/a', sub: 'not read yet' })
  expect(tile('Released')).toMatchObject({ value: 'n/a', sub: 'not read yet' })
  const text = queueText(shown, NOW, false)
  expect(text).toContain('1. shared-config: steps not read yet (unread)')
  expect(text).toContain('Not read from GitHub yet: shared-config. Its place in this order may be wrong.')
  expect(text).not.toContain('left')
  expect(text).not.toContain('error')
})

test('beside projects that were read, the one that was not is left out of the sums and named', () => {
  const shown = board({ rows: [row({ visibility: 'PUBLIC' }), { ...UNREAD, repo: 'beta', group: 'hold', priority: 'hold' }] })
  const view = boardView(shown, NOW)
  const tile = (label: string) => view.tiles.find(one => one.label === label)

  expect(tile('Steps merged')).toMatchObject({ value: '25%', sub: '1 of 4, 1 project not read yet' })
  expect(tile('Public repos')).toMatchObject({ value: '1 of 1', sub: '0 private' })
  expect(view.cards[1]?.left).toBe('on hold')
  expect(queueText(shown, NOW, false)).toContain('2. beta: steps not read yet, on hold (unread)')
  // Nothing of this is said of projects that were read.
  expect(queueText(board(), NOW, false)).not.toContain('Not read from GitHub')
})

test('a card whose last reads failed says nothing but its status line', () => {
  const silent = row({ missed: 3, status: { state: 'idle', text: 'GitHub did not answer' }, badge: 'verified' })
  const card = boardView(board({ rows: [silent] }), NOW).cards[0]

  expect(card?.badge.label).toBe('Plan verified')
  expect(card?.status).toBe('GitHub did not answer')
  expect(card?.progress).toBe('1 of 4 merged, 25%')
})

test('the window of a project that was not read yet does not say that no pull request is open', () => {
  const windowOf = (one: Row) => boardView(board({ rows: [one], decisions: [] }), NOW).cards[0]?.detail.views.now.empty?.text

  expect(windowOf(UNREAD)).toBe('Nothing is known to wait for you in this project. Its pull requests were not read from GitHub yet.')
  expect(windowOf(row())).toBe('Nothing waits for you in this project, and no pull request is open.')
})

test('while some projects were not read, the queue names those that wait for them, and no tile says there is no release', () => {
  const waits = row({ repo: 'alpha', group: 'waiting', left: 1, workable: 0, waitsOn: 'beta: Core', isWaitUnsure: true })
  const shown = board({ rows: [waits, { ...UNREAD, repo: 'beta' }] })

  expect(queueText(shown, NOW, false)).toContain(
    'Not read from GitHub yet: beta. Its place in this order may be wrong, and so may that of what waits for it: alpha.',
  )
  expect(boardView(shown, NOW).tiles.find(one => one.label === 'Released')).toMatchObject({ value: 'n/a', sub: 'not read yet' })
  expect(boardView(shown, NOW).cards[0]).toMatchObject({
    left: '1 step left',
    waits: 'may wait for beta: Core (not read yet)',
  })
  expect(boardView(shown, NOW).cards[0]?.detail.views.head.caption).toBe('May wait for beta: Core (not read yet), 1 of 4 merged')
  const step = { name: 'P1', state: 'planned' as const, pr: null, waits: 'beta: Core', isWaitUnsure: true as const }
  expect(boardView(board({ rows: [row({ steps: [step] })] }), NOW).cards[0]?.detail.track[0]?.note).toBe(
    'may wait for beta: Core (not read yet)',
  )
  // Nothing is counted as standing behind a project whose steps are not known.
  const asked = { id: 'd1', kind: 'question' as const, project: 'beta', question: 'Which?', detail: null, options: ['a', 'b'], askedAt: NOW, answer: null, answeredAt: null }
  expect(needsOf({ ...shown, decisions: [asked] }, NOW)[0]?.holds).toBeNull()
})

test('a step whose name ends like an unsure wait is not taken for one', () => {
  const sure = row({ group: 'waiting', left: 1, workable: 0, waitsOn: 'beta: Core (not read yet)' })

  expect(boardView(board({ rows: [sure] }), NOW).cards[0]?.waits).toBe('waits for beta: Core (not read yet)')
})

// Lists in order: a chain across two projects, its first list in other-repo.
const chainList = (id: string, project: string, title: string, place: number, part: Record<string, unknown> = {}) => ({
  id,
  project,
  title,
  postedAt: NOW - 10 * 60_000,
  closedAt: null,
  chain: { id: 'q1', title: 'Server setup', place },
  steps: [
    { kind: 'do' as const, text: `${title}: first.`, state: 'current' as const },
    { kind: 'command' as const, text: `${title}: second.`, command: 'ls -l', where: 'on the board', state: 'waiting' as const },
  ],
  ...part,
})
const CHAIN_BOARD = (part: Partial<Dashboard> = {}) =>
  board({
    // GitHub tells nothing for either: the status line is free to say what the hand work waits for.
    rows: [row({ status: { state: 'idle', text: 'No pull request open' } }), row({ repo: 'other-repo' })],
    waiting: [],
    checklists: [
      chainList('c1', 'other-repo', 'Disk ready', 1),
      chainList('c2', 'shared-config', 'Folders', 2, { after: 'c1', gate: true }),
      chainList('c3', 'shared-config', 'Shares', 3, { after: 'c2' }),
    ],
    ...part,
  })
const windowOf = (view: ReturnType<typeof boardView>, repo: string) =>
  view.cards.find(card => card.repo === repo)?.detail.views

test('only a list that can be worked is in "Needs you", the tile and the steps; lists that wait come apart, read-only', () => {
  const view = boardView(CHAIN_BOARD(), NOW)

  expect(view.needs.map(one => [one.project, one.text])).toEqual([
    ['other-repo', 'Server setup, list 1 of 3: Disk ready · step 1 of 2'],
  ])
  expect(view.tiles.find(one => one.label === 'Waiting on you')).toMatchObject({ value: '1', sub: '1 list of steps' })
  expect(view.steps.map(one => [one.id, one.chain])).toEqual([['c1', 'Server setup, list 1 of 3']])
  expect(view.queued.map(one => [one.id, one.project, one.waits, one.chain])).toEqual([
    ['c2', 'shared-config', 'Waits for list 1', 'Server setup, list 2 of 3'],
    ['c3', 'shared-config', 'Waits for list 2', 'Server setup, list 3 of 3'],
  ])
  // Its steps, to read ahead: no state to set, no fingerprint, nothing to run.
  expect(view.queued[0]?.steps[1]).toEqual({
    number: 2,
    text: 'Folders: second.',
    command: 'ls -l',
    where: 'on the board',
    asks: null,
    cannotUndo: false,
    warn: null,
    expect: null,
    takes: null,
  })
  // The step card reads on from a list's last step into the list that waits
  // behind it, and on from there.
  expect(view.steps.map(one => [one.id, one.place, one.nextList])).toEqual([['c1', 'list 1 of 3', 'c2']])
  expect(view.queued.map(one => [one.id, one.place, one.nextList])).toEqual([
    ['c2', 'list 2 of 3', 'c3'],
    ['c3', 'list 3 of 3', null],
  ])
})

test('the window shows the chain in order: the list in front with its buttons, the lists that wait greyed with what they wait for', () => {
  const view = boardView(CHAIN_BOARD(), NOW)
  const lines = [
    { place: 1, title: 'Disk ready', project: 'other-repo', state: 'now', words: 'step 1 of 2', checklist: 'c1' },
    { place: 2, title: 'Folders', project: 'shared-config', state: 'waits', words: '2 steps · Waits for list 1', checklist: 'c2' },
    { place: 3, title: 'Shares', project: 'shared-config', state: 'waits', words: '2 steps · Waits for list 2', checklist: 'c3' },
  ]

  const front = windowOf(view, 'other-repo')?.now.waits
  expect(front?.map(one => [one.key, one.kind])).toEqual([['steps:c1', 'steps']])
  expect(front?.[0]).toMatchObject({ chainTitle: 'Server setup', chain: lines })

  // In the other project's window the chain shows as one greyed block.
  const behind = windowOf(view, 'shared-config')?.now
  expect(behind?.waits).toEqual([
    {
      key: 'chain:q1',
      kind: 'queued',
      label: 'Waits',
      text: 'Server setup: Folders waits for other-repo: Disk ready',
      age: expect.any(String),
      chainTitle: 'Server setup',
      chain: lines,
    },
  ])
  // Nothing there can be done now: it is not counted as waiting for the user.
  expect(behind?.count).toBe(0)
  expect(view.cards.find(card => card.repo === 'shared-config')?.status).toBe('Hand work waits for other-repo: Disk ready')
})

test('a chain names the lists that ended, and what stands, in its own words', () => {
  const ends = [
    { id: 'c1', project: 'other-repo', title: 'Disk ready', how: 'finished' as const, at: NOW - 60_000, chain: { id: 'q1', title: 'Server setup', place: 1 } },
    { id: 'c2', project: 'shared-config', title: 'Folders', how: 'finished' as const, at: NOW - 30_000, gate: true as const, chain: { id: 'q1', title: 'Server setup', place: 2 } },
  ]
  const gated = boardView(
    CHAIN_BOARD({ checklists: [chainList('c3', 'shared-config', 'Shares', 3, { after: 'c2' })], listEnds: ends }),
    NOW,
  )

  expect(windowOf(gated, 'shared-config')?.now.waits[0]).toMatchObject({
    kind: 'queued',
    text: 'Server setup: Shares waits for the orchestrator to check list 2',
    chain: [
      { place: 1, state: 'done', words: expect.stringMatching(/^done /), checklist: null },
      { place: 2, state: 'done', words: expect.stringMatching(/^done /), checklist: null },
      { place: 3, state: 'waits', words: '2 steps · Waits for the orchestrator to check list 2', checklist: 'c3' },
    ],
  })
  expect(gated.needs).toEqual([])
  expect(queueText(CHAIN_BOARD({ checklists: [chainList('c3', 'shared-config', 'Shares', 3, { after: 'c2' })], listEnds: ends }), NOW, false)).toContain(
    'Chain q1 waits for your check of c2: read it back with the steps tool (id q1, read true), then call it with id c3 and go true once you have judged the answers.',
  )

  const closed = CHAIN_BOARD({
    checklists: [chainList('c2', 'shared-config', 'Folders', 2, { after: 'c1' })],
    listEnds: [{ ...ends[0], how: 'closed' as const } as never],
  })
  expect(queueText(closed, NOW, false)).toContain('Chain q1 stands: c1 was closed before it was finished. Open c2 with go true, or close it.')
  expect(boardView(closed, NOW).cards.find(card => card.repo === 'shared-config')?.status).toBe(
    'Hand work waits: other-repo: Disk ready was closed before it was finished',
  )

  const { chain: _none, ...lone } = chainList('c5', 'shared-config', 'Lone', 1, { after: 'c4' })
  expect(queueText(CHAIN_BOARD({ checklists: [lone] }), NOW, false)).toContain(
    'Checklist c5 waits for c4, which the dashboard no longer knows. Open it with go true, or close it.',
  )
  // A chain that only waits for its next list to be worked needs nothing of the orchestrator.
  expect(queueText(CHAIN_BOARD(), NOW, false)).not.toContain('Chain q1')
})

// A chain that only the orchestrator can let go on: one grey line under
// "Needs you", not counted, that opens the project's window at the chain.
const ENDED = {
  c1: { id: 'c1', project: 'other-repo', title: 'Disk ready', how: 'finished' as const, at: NOW - 60_000, chain: { id: 'q1', title: 'Server setup', place: 1 } },
  c2: { id: 'c2', project: 'shared-config', title: 'Folders', how: 'finished' as const, at: NOW - 30_000, gate: true as const, chain: { id: 'q1', title: 'Server setup', place: 2 } },
}
const SHARES = chainList('c3', 'shared-config', 'Shares', 3, { after: 'c2' })

test('a chain held at a gate shows one grey line for the orchestrator, not counted', () => {
  const view = boardView(CHAIN_BOARD({ checklists: [SHARES], listEnds: [ENDED.c1, ENDED.c2] }), NOW)

  expect(view.held).toEqual([
    {
      key: 'held:q1',
      label: 'Orchestrator',
      project: 'shared-config',
      text: 'Server setup: list 3 waits for the orchestrator to check list 2',
      age: 'finished 30 s ago',
      open: { project: 'shared-config', at: 'chain:q1' },
    },
  ])
  // It is not the user's to do: not in "Needs you", the tile or the window's count.
  expect(view.needs).toEqual([])
  expect(view.tiles.find(one => one.label === 'Waiting on you')).toMatchObject({ value: '0', sub: 'nothing' })
  expect(windowOf(view, 'shared-config')?.now.count).toBe(0)
  // The window it opens has the chain's row under that key.
  expect(windowOf(view, 'shared-config')?.now.waits.map(one => one.key)).toEqual(['chain:q1'])
})

test('a chain whose list before was closed unfinished, or is no longer known, shows a grey line too', () => {
  const closed = boardView(
    CHAIN_BOARD({ checklists: [chainList('c2', 'shared-config', 'Folders', 2, { after: 'c1' })], listEnds: [{ ...ENDED.c1, how: 'closed' as const }] }),
    NOW,
  )
  expect(closed.held.map(one => [one.text, one.age])).toEqual([
    ['Server setup stands: list 1 was closed before it was finished', 'closed 60 s ago'],
  ])
  expect(closed.needs).toEqual([])

  const unknown = boardView(CHAIN_BOARD({ checklists: [SHARES], listEnds: [] }), NOW)
  expect(unknown.held.map(one => [one.text, one.age])).toEqual([
    ['Server setup stands: list 3 waits for c2, which the dashboard no longer knows', null],
  ])

  // A list outside a chain is named by its project and title, and opens at its own row.
  const { chain: _none, ...lone } = chainList('c5', 'shared-config', 'Lone', 1, { after: 'c4' })
  expect(boardView(CHAIN_BOARD({ checklists: [lone] }), NOW).held).toEqual([
    {
      key: 'held:c5',
      label: 'Orchestrator',
      project: 'shared-config',
      text: 'shared-config: Lone stands: it waits for c4, which the dashboard no longer knows',
      age: null,
      open: { project: 'shared-config', at: 'queued:c5' },
    },
  ])
})

test('a chain that waits only for its list in front to be worked shows no grey line, and the line goes after go or close', () => {
  expect(boardView(CHAIN_BOARD(), NOW).held).toEqual([])
  // The list in front stands on a step that did not work: still the user's to do.
  const failed = chainList('c1', 'other-repo', 'Disk ready', 1, {
    steps: [{ kind: 'do', text: 'x', state: 'failed', userNote: 'No disk.' }],
  })
  expect(boardView(CHAIN_BOARD({ checklists: [failed, chainList('c2', 'shared-config', 'Folders', 2, { after: 'c1' })] }), NOW).held).toEqual([])

  // After go the list is open; after close it is gone.
  const { after: _gone, ...opened } = SHARES
  expect(boardView(CHAIN_BOARD({ checklists: [{ ...opened, openedAt: NOW }], listEnds: [ENDED.c1, ENDED.c2] }), NOW).held).toEqual([])
  expect(boardView(CHAIN_BOARD({ checklists: [], listEnds: [ENDED.c1, ENDED.c2] }), NOW).held).toEqual([])
  expect(boardView(null, NOW).held).toEqual([])
})

test('lists from before chains show as before: each can be worked, with no chain', () => {
  const view = boardView(board({ checklists: [handWork()] }), NOW)

  expect(view.steps.map(one => [one.id, one.chain, one.place, one.nextList])).toEqual([['c1', null, null, null]])
  expect(view.queued).toEqual([])
  expect(view.needs[0]?.text).toBe('Check the stick · step 2 of 2')
})

test('the step card gets the warning, the expected output and the time of each step, and null for a step without them', () => {
  const list = handWork({
    steps: [
      { kind: 'command', text: 'Write it.\n\n- card **B**', command: 'dd if=a of=b', state: 'current', warn: 'Finish before 18:00.', expect: 'A line\n`ok`', takes: 'about 25 minutes' },
      { kind: 'do', text: 'Look.', state: 'waiting' },
    ],
  })
  const view = boardView(board({ checklists: [list] }), NOW)

  expect(view.steps[0]?.steps.map(step => [step.text, step.warn, step.expect, step.takes])).toEqual([
    ['Write it.\n\n- card **B**', 'Finish before 18:00.', 'A line\n`ok`', 'about 25 minutes'],
    ['Look.', null, null, null],
  ])
  // "Needs you" and the window's row name the list and the step, never the step's text.
  expect(view.needs[0]?.text).toBe('Check the stick · step 1 of 2')
  expect(windowOf(view, 'shared-config')?.now.waits[0]?.text).toBe('Check the stick · step 1 of 2')
})

// The newest ended list of a chain, kept to be read back from the list in front.
const keptEnd = (part: Record<string, unknown> = {}) => ({
  id: 'c1',
  project: 'other-repo',
  title: 'Disk ready',
  how: 'finished' as const,
  at: NOW - 5 * 60_000,
  chain: { id: 'q1', title: 'Server setup', place: 1 },
  steps: [
    { kind: 'check' as const, text: 'Is the disk there?', state: 'done' as const, asks: 'its name', answer: 'disk-one' },
    { kind: 'command' as const, text: 'List it.', command: 'ls -l', where: 'on the board', state: 'skipped' as const, warn: 'Read only.' },
    { kind: 'do' as const, text: 'Label it.', state: 'failed' as const, userNote: 'No label left.', note: 'Any label will do.' },
  ],
  ...part,
})
const KEPT_BOARD = (part: Partial<Dashboard> = {}) =>
  CHAIN_BOARD({
    checklists: [chainList('c2', 'shared-config', 'Folders', 2), chainList('c3', 'shared-config', 'Shares', 3, { after: 'c2' })],
    listEnds: [keptEnd() as never],
    ...part,
  })

test('the list in front of a chain carries the list before it, read-only, with the answers given', () => {
  const view = boardView(KEPT_BOARD(), NOW)

  expect(view.steps.map(one => one.id)).toEqual(['c2'])
  expect(view.steps[0]?.before).toEqual({
    id: 'c1',
    title: 'Disk ready',
    place: 'list 1 of 3',
    ended: 'Finished 5 min ago',
    steps: [
      { number: 1, state: 'done', text: 'Is the disk there?', warn: null, expect: null, takes: null, note: null, userNote: null, asks: 'its name', answer: 'disk-one', command: null, where: null, cannotUndo: false },
      { number: 2, state: 'skipped', text: 'List it.', warn: 'Read only.', expect: null, takes: null, note: null, userNote: null, asks: null, answer: null, command: 'ls -l', where: 'on the board', cannotUndo: false },
      { number: 3, state: 'failed', text: 'Label it.', warn: null, expect: null, takes: null, note: 'Any label will do.', userNote: 'No label left.', asks: null, answer: null, command: null, where: null, cannotUndo: false },
    ],
  })
  // Nothing on it can be pressed: no fingerprint, no current step.
  expect(JSON.stringify(view.steps[0]?.before)).not.toContain('fingerprint')
  const closed = boardView(KEPT_BOARD({ listEnds: [keptEnd({ how: 'closed' }) as never] }), NOW)
  expect(closed.steps[0]?.before?.ended).toBe('Closed 5 min ago, before it was finished')
})

test('a list outside a chain, or one whose chain kept nothing, has no list before it', () => {
  expect(boardView(board({ checklists: [handWork()] }), NOW).steps[0]?.before).toBe(null)
  expect(boardView(CHAIN_BOARD(), NOW).steps[0]?.before).toBe(null)
  const { steps: _none, ...bare } = keptEnd()
  expect(boardView(KEPT_BOARD({ listEnds: [bare as never] }), NOW).steps[0]?.before).toBe(null)
  // Kept for another chain: not this one's.
  const other = keptEnd({ chain: { id: 'q9', title: 'Other', place: 1 } })
  expect(boardView(KEPT_BOARD({ listEnds: [other as never] }), NOW).steps[0]?.before).toBe(null)
})

test('a board too large because of kept lists leaves their texts out first, and still fits', () => {
  // 8 chains, each with a kept list of 20 steps of 1500 characters, long
  // expected output and long answers: about 1.3 MB.
  const big = (chain: number) => ({
    id: `k${chain}`,
    project: 'other-repo',
    title: `Kept ${chain}`,
    how: 'finished' as const,
    at: NOW - 60_000,
    chain: { id: `q${chain}`, title: `Chain ${chain}`, place: 1 },
    steps: Array.from({ length: 20 }, () => ({
      kind: 'check' as const,
      text: 'x'.repeat(1500),
      expect: 'y'.repeat(400),
      asks: 'what it printed',
      answer: 'z'.repeat(4000),
      state: 'done' as const,
    })),
  })
  const value = CHAIN_BOARD({
    checklists: Array.from({ length: 8 }, (_, chain) =>
      chainList(`n${chain}`, 'shared-config', `Next ${chain}`, 2, { chain: { id: `q${chain}`, title: `Chain ${chain}`, place: 2 } }),
    ),
    listEnds: Array.from({ length: 8 }, (_, chain) => big(chain)) as never,
  })

  expect(JSON.stringify(boardView(value, NOW)).length).toBeGreaterThan(900_000)
  const fitted = fitBoard(value, NOW, false)
  expect(fitted.level).toBe(1)
  expect(JSON.parse(fitted.body).steps.map((one: { before: unknown }) => one.before)).toEqual(Array(8).fill(null))
  // The lists in front keep their own texts.
  expect(JSON.parse(fitted.body).steps[0].steps[0].text).toBe('Next 0: first.')
})

test('a project whose next step waits says so on its card, in its window and in the queue', () => {
  const steps: Row['steps'] = [
    { name: 'Phase 1', state: 'done', pr: null },
    { name: 'Phase 2', state: 'planned', pr: null, waits: 'delta: Release 2.0' },
    { name: 'Phase 3', state: 'planned', pr: null },
    { name: 'Phase 4', state: 'planned', pr: null },
  ]
  const next = row({
    repo: 'alpha',
    steps,
    merged: 1,
    total: 4,
    group: 'waiting',
    left: 2,
    waitsOn: 'delta: Release 2.0',
    isNextWaiting: true,
    badge: 'blocked',
    status: { state: 'idle', text: 'next: Phase 2' },
  })
  const value = board({ rows: [row({ repo: 'delta', status: { state: 'idle', text: 'next: Release 2.0' } }), next] })
  const card = boardView(value, NOW).cards.find(one => one.repo === 'alpha')

  expect(card?.left).toBe('2 steps left')
  expect(card?.waits).toBe('the next waits for delta: Release 2.0')
  expect(card?.status).toBe('Waits for delta: Release 2.0')
  expect(viewsOf(value, 'alpha')?.head.caption).toBe('Waits for delta: Release 2.0, 1 of 4 merged')
  expect(viewsOf(value, 'alpha')?.plan.facts).toBe('1 of 4 merged, 2 steps left, the next waits for delta: Release 2.0')
  expect(queueText(value, NOW, false).split('\n')).toContain(
    '2. alpha: 2 steps left, the next waits for delta: Release 2.0 (blocked)',
  )
  // The orchestrator's own words stay on the card.
  const reported = board({
    rows: [{ ...next, status: { state: 'blocked', text: 'waits for the stick check' }, statusAt: NOW - 60_000 }],
  })
  expect(boardView(reported, NOW).cards[0]?.status).toBe('waits for the stick check')
})

test('a project whose plan leaves nothing to do now names what it waits for on its card', () => {
  const value = board({
    rows: [
      row({
        repo: 'gamma',
        group: 'waiting',
        left: 1,
        workable: 0,
        waitsOn: 'alpha: Phase 2',
        badge: 'blocked',
        status: { state: 'idle', text: 'next: Adopt' },
      }),
    ],
  })

  expect(boardView(value, NOW).cards[0]?.status).toBe('Waits for alpha: Phase 2')
})

test('a project whose next step waits counts as held up by the project it waits for', () => {
  const needs = needsOf(
    board({
      decisions: [question({ project: 'delta' })],
      rows: [
        row({ repo: 'delta' }),
        row({ repo: 'alpha', group: 'waiting', left: 2, waitsOn: 'delta: Release 2.0', isNextWaiting: true }),
        row({ repo: 'beta', group: 'waiting', left: 1, workable: 0, waitsOn: 'delta: Release 2.0' }),
        // Only a later step waits: it can go on now.
        row({ repo: 'gamma', left: 1, waitsOn: 'delta: Release 2.0' }),
      ],
    }),
    NOW,
  )

  expect(needs[0]?.holds).toBe('2 projects wait behind delta')
})

test('a card whose GitHub reads keep failing says so, though its plan or its hand work waits', () => {
  const silent = { missed: 3, status: { state: 'idle' as const, text: 'GitHub did not answer' } }
  const planWait = board({
    rows: [row({ repo: 'gamma', group: 'waiting', left: 2, waitsOn: 'alpha: Phase 2', isNextWaiting: true, badge: 'blocked', ...silent })],
  })
  expect(boardView(planWait, NOW).cards[0]?.status).toBe('GitHub did not answer')

  const chain = CHAIN_BOARD()
  const handWait = { ...chain, rows: chain.rows.map(one => (one.repo === 'shared-config' ? { ...one, ...silent } : one)) }
  expect(boardView(handWait, NOW).cards.find(card => card.repo === 'shared-config')?.status).toBe('GitHub did not answer')
})

test('a next step that waits names its wait on the card also when it has a branch already', () => {
  const value = board({
    rows: [
      row({
        repo: 'gamma',
        group: 'waiting',
        left: 1,
        waitsOn: 'alpha: Phase 2',
        isNextWaiting: true,
        badge: 'blocked',
        status: { state: 'working', text: 'Adopt' },
      }),
    ],
  })
  expect(boardView(value, NOW).cards[0]?.status).toBe('Waits for alpha: Phase 2')
  // A pull request that is not ready yet says so instead.
  const notReady = board({
    rows: [
      row({
        repo: 'gamma',
        group: 'waiting',
        left: 1,
        workable: 0,
        waitsOn: 'alpha: Phase 2',
        badge: 'blocked',
        pr: { number: 5 } as Row['pr'],
        status: { state: 'working', text: '#5 is not ready yet: review' },
      }),
    ],
  })
  expect(boardView(notReady, NOW).cards[0]?.status).toBe('#5 is not ready yet: review')
})
