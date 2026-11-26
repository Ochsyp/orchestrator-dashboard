import { expect, test } from 'claude-code/testing'

import type { ClassifiedStep, Decision, HistoryLine, Pr, PrFacts } from '../types'
import {
  addTokens,
  entryStats,
  noteReady,
  noteRound,
  parseUsage,
  phaseStats,
  restoreFacts,
  spanWords,
  tokenWords,
  tokensOf,
  totalsOf,
  weekLine,
  weekStart,
  weekNumbers,
  weekTile,
  weeksOf,
} from './stats'

const T0 = Date.parse('2026-11-14T10:00:00Z')
const MIN = 60_000
const BUCKET = 5 * MIN
const usage = (buckets: unknown) => JSON.stringify({ version: 1, updatedAt: T0, buckets })

test('the usage file is read as buckets, and anything else in it is left out', () => {
  const text = usage([
    [T0, 10, 1, 100, 5],
    [T0 + BUCKET, 20, 2, 200, 6],
    // No bucket: too short, a text in it, a negative count, a time that is none.
    [T0, 1, 2],
    [T0, 'a', 1, 1, 1],
    [T0, -5, 1, 1, 1],
    [null, 1, 1, 1, 1],
    'x',
  ])

  expect(parseUsage(text)).toEqual([
    [T0, 10, 1, 100, 5],
    [T0 + BUCKET, 20, 2, 200, 6],
  ])
  expect(parseUsage('not json')).toEqual([])
  expect(parseUsage('{"buckets":7}')).toEqual([])
  expect(parseUsage('[]')).toEqual([])
  // Sorted by time, whatever order the file has, and never more than 30,000.
  expect(parseUsage(usage([[T0 + BUCKET, 1, 1, 1, 1], [T0, 2, 2, 2, 2]])).map(one => one[0])).toEqual([T0, T0 + BUCKET])
  const many = Array.from({ length: 30_050 }, (_, index) => [T0 + index * BUCKET, 1, 1, 1, 1])
  expect(parseUsage(usage(many)).length).toBe(30_000)
})

test('tokens are summed over a span; a bucket counts where it starts', () => {
  const buckets = [
    [T0, 10, 1, 100, 5],
    [T0 + BUCKET, 20, 2, 200, 6],
    [T0 + 2 * BUCKET, 40, 4, 400, 7],
  ]

  expect(tokensOf(buckets, T0, T0 + 2 * BUCKET)).toEqual({ input: 30, output: 3, cacheRead: 300, cacheWrite: 11 })
  expect(tokensOf(buckets, null, null)).toEqual({ input: 70, output: 7, cacheRead: 700, cacheWrite: 18 })
  expect(tokensOf(buckets, T0 + 9 * BUCKET, null)).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
})

test('token counts are said in three figures: written, read new, read again from the cache', () => {
  expect(tokenWords({ input: 1200, output: 85_400, cacheRead: 40_300_000, cacheWrite: 1_298_800 })).toBe(
    'out 85k · new in 1.3M · cached 40M',
  )
  expect(tokenWords({ input: 0, output: 950, cacheRead: 0, cacheWrite: 0 })).toBe('out 950 · new in 0 · cached 0')
  expect(tokenWords({ input: 0, output: 12_340_000, cacheRead: 1_207_100_000, cacheWrite: 75_400_000 })).toBe(
    'out 12M · new in 75M · cached 1.2B',
  )
  // Nothing counted is nothing to say.
  expect(tokenWords({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })).toBe(null)
  // A count that rounds up to a thousand of its unit moves to the next one.
  expect(tokenWords({ input: 0, output: 999_999, cacheRead: 999_999_999, cacheWrite: 999 })).toBe(
    'out 1M · new in 999 · cached 1B',
  )
  expect(tokenWords({ input: 0, output: 9_960_000, cacheRead: 999_400, cacheWrite: 1000 })).toBe(
    'out 10M · new in 1k · cached 999k',
  )
})

test('a span of time is said in its two largest units', () => {
  expect(spanWords(20_000)).toBe('under a minute')
  expect(spanWords(MIN - 1)).toBe('under a minute')
  expect(spanWords(MIN)).toBe('1 min')
  expect(spanWords(24 * 60 * MIN)).toBe('1 d')
  expect(spanWords(24 * 60 * MIN + 59 * MIN)).toBe('1 d')
  expect(spanWords(42 * MIN)).toBe('42 min')
  expect(spanWords(3 * 60 * MIN + 10 * MIN)).toBe('3 h 10 min')
  expect(spanWords(5 * 60 * MIN)).toBe('5 h')
  expect(spanWords(2 * 24 * 60 * MIN + 4 * 60 * MIN + 30 * MIN)).toBe('2 d 4 h')
  expect(spanWords(-5)).toBe('under a minute')
})

test('each finished step says how long it took since the step before it, and the tokens in between', () => {
  // Newest first, as the window shows them.
  const lines: HistoryLine[] = [
    { at: T0 + 100 * MIN, kind: 'step', text: 'third' },
    { at: T0 + 90 * MIN, kind: 'answer', text: 'an answer of the user' },
    { at: T0 + 40 * MIN, kind: 'step', text: 'second' },
    { at: T0, kind: 'step', text: 'first' },
  ]
  const buckets = [
    [T0 - BUCKET, 9, 9, 9, 9],
    [T0 + 5 * MIN, 0, 100, 1000, 10],
    [T0 + 45 * MIN, 0, 200, 2000, 20],
    [T0 + 95 * MIN, 0, 400, 4000, 40],
    [T0 + 100 * MIN, 0, 800, 8000, 80],
  ]

  expect(entryStats(lines, buckets)).toEqual([
    // From "second" to "third": the buckets that start in between.
    { took: '1 h', tokens: 'out 600 · new in 60 · cached 6k' },
    // Only a step the project finished gets figures.
    { took: null, tokens: null },
    { took: '40 min', tokens: 'out 100 · new in 10 · cached 1k' },
    // The oldest line that is loaded: the step before it is not known.
    { took: null, tokens: null },
  ])
  // Without counts the time still shows.
  expect(entryStats(lines, [])[0]).toEqual({ took: '1 h', tokens: null })
  expect(entryStats([], buckets)).toEqual([])
})

const pull = (number: number, createdAt: string, mergedAt: string | null): Pr => ({
  number,
  title: `pull request ${number}`,
  state: mergedAt === null ? 'OPEN' : 'MERGED',
  headRefName: `phase/${number}`,
  mergedAt,
  createdAt,
  isDraft: false,
  checks: 'SUCCESS',
  mergeable: true,
  headOid: 'a'.repeat(40),
  isCrossRepository: false,
  author: 'someone',
})
const decision = (askedAt: number, answeredAt: number | null, project = 'alpha'): Decision => ({
  id: `d${askedAt}`,
  project,
  kind: 'plan',
  question: 'q',
  detail: null,
  options: ['a', 'b'],
  askedAt,
  answer: answeredAt === null ? null : 'a',
  answeredAt,
})

test('a merged step says how long it took, how long its pull request stood open, the waiting, the rounds and the tokens', () => {
  const steps: ClassifiedStep[] = [
    { name: 'one', state: 'done', pr: 1 },
    { name: 'two', state: 'done', pr: 2 },
    { name: 'three', state: 'planned', pr: null },
  ]
  const prs = [
    pull(1, '2026-11-14T08:00:00Z', '2026-11-14T10:00:00Z'),
    // Opened three hours after the first was merged, merged two hours later.
    pull(2, '2026-11-14T13:00:00Z', '2026-11-14T15:00:00Z'),
  ]
  const merged1 = T0
  const merged2 = T0 + 5 * 60 * MIN
  const buckets = [
    [merged1 - BUCKET, 0, 7, 7, 7],
    [merged1 + 10 * MIN, 0, 100, 1000, 10],
    [merged2 - BUCKET, 0, 200, 2000, 20],
    [merged2, 0, 9, 9, 9],
  ]

  expect(
    phaseStats({
      repo: 'alpha',
      steps,
      prs,
      buckets,
      // Ready half an hour before the merge; reviewed twice.
      facts: { 'alpha#2': { readyAt: merged2 - 30 * MIN, rounds: 2 }, 'beta#2': { readyAt: 1, rounds: 9 } },
      decisions: [
        // Asked in the span and answered an hour later: counts.
        decision(merged1 + 60 * MIN, merged1 + 120 * MIN),
        // Another project's, and one from before the span: neither counts.
        decision(merged1 + 60 * MIN, merged1 + 120 * MIN, 'beta'),
        decision(merged1 - 180 * MIN, merged1 - 170 * MIN),
      ],
      now: merged2 + 60 * MIN,
    }),
  ).toEqual([
    // The first step has no step before it: only what its pull request says.
    ['pull request open 2 h', 'out 7 · new in 7 · cached 7'],
    ['took 5 h', 'pull request open 2 h', 'waited for you 1 h 30 min', '2 review rounds', 'out 300 · new in 30 · cached 3k'],
    null,
  ])
})

test('a step whose pull request is still open counts up to now', () => {
  const steps: ClassifiedStep[] = [
    { name: 'one', state: 'done', pr: 1 },
    { name: 'two', state: 'active', pr: 2 },
    // Active without a pull request, and one whose pull request is not in the list.
    { name: 'three', state: 'active', pr: null },
    { name: 'four', state: 'done', pr: 44 },
  ]
  const prs = [pull(1, '2026-11-14T08:00:00Z', '2026-11-14T10:00:00Z'), pull(2, '2026-11-14T11:00:00Z', null)]
  const now = T0 + 3 * 60 * MIN

  expect(
    phaseStats({
      repo: 'alpha',
      steps,
      prs,
      buckets: [],
      facts: { 'alpha#2': { readyAt: now - 20 * MIN, rounds: 1 } },
      // Still unanswered: it waits until now.
      decisions: [decision(now - 10 * MIN, null)],
      now,
    }),
  ).toEqual([
    ['pull request open 2 h'],
    // Ready for 20 minutes, and a question open for the last 10 of them:
    // the same 20 minutes, not 30.
    ['3 h so far', 'pull request open 2 h', 'waited for you 20 min', '1 review round'],
    null,
    null,
  ])
})

test('time waited for the user is counted once, and only inside the step', () => {
  const steps: ClassifiedStep[] = [
    { name: 'one', state: 'done', pr: 1 },
    { name: 'two', state: 'done', pr: 2 },
  ]
  const prs = [
    pull(1, '2026-11-14T08:00:00Z', '2026-11-14T10:00:00Z'),
    pull(2, '2026-11-14T11:00:00Z', '2026-11-14T14:00:00Z'),
  ]
  const end = T0 + 4 * 60 * MIN
  const waited = (facts: Record<string, PrFacts>, decisions: Decision[]) =>
    phaseStats({ repo: 'alpha', steps, prs, buckets: [], facts, decisions, now: end + 60 * MIN })[1]?.find(part =>
      part.startsWith('waited'),
    )

  // Ready for the last hour, with a merge question asked a minute later and never answered.
  expect(waited({ 'alpha#2': { readyAt: end - 60 * MIN, rounds: 0 } }, [decision(end - 59 * MIN, null)])).toBe(
    'waited for you 1 h',
  )
  // Two questions open during the same hour.
  expect(waited({}, [decision(end - 60 * MIN, end), decision(end - 59 * MIN, end)])).toBe('waited for you 1 h')
  // Asked ten minutes before the step began, answered two hours into it: the two hours are this step's.
  expect(waited({}, [decision(T0 - 10 * MIN, T0 + 120 * MIN)])).toBe('waited for you 2 h')
  // Two waits that do not touch add up; one that ended before the step, or began after it, counts nothing.
  expect(
    waited({}, [
      decision(T0 + 10 * MIN, T0 + 20 * MIN),
      decision(T0 + 60 * MIN, T0 + 80 * MIN),
      decision(T0 - 60 * MIN, T0 - 30 * MIN),
      decision(end + 5 * MIN, null),
    ]),
  ).toBe('waited for you 30 min')
  // Ready only after the merge (a clock that disagrees): nothing.
  expect(waited({ 'alpha#2': { readyAt: end + MIN, rounds: 0 } }, [])).toBe(undefined)
})

test('the step before is the last merge before the pull request was opened; a closed one says nothing', () => {
  const steps: ClassifiedStep[] = [
    { name: 'one', state: 'done', pr: 1 },
    { name: 'two', state: 'done', pr: 2 },
    { name: 'three', state: 'done', pr: 3 },
    { name: 'four', state: 'planned', pr: 4 },
  ]
  const prs = [
    pull(1, '2026-11-14T06:00:00Z', '2026-11-14T08:00:00Z'),
    pull(2, '2026-11-14T08:30:00Z', '2026-11-14T10:00:00Z'),
    // Opened in the very second the second one was merged.
    pull(3, '2026-11-14T10:00:00Z', '2026-11-14T13:00:00Z'),
    { ...pull(4, '2026-11-14T13:30:00Z', null), state: 'CLOSED' as const },
  ]

  const stats = phaseStats({ repo: 'alpha', steps, prs, buckets: [], facts: {}, decisions: [], now: T0 + 600 * MIN })
  // Three hours since the second merge, not five since the first.
  expect(stats[2]).toEqual(['took 3 h', 'pull request open 3 h'])
  expect(stats[3]).toBe(null)
})

test("a step's own merge is never the step before it", () => {
  // Opened and merged in the same second, as an imported history can be.
  const prs = [pull(1, '2026-11-14T10:00:00Z', '2026-11-14T10:00:00Z')]

  expect(
    phaseStats({
      repo: 'alpha',
      steps: [{ name: 'one', state: 'done', pr: 1 }],
      prs,
      buckets: [],
      facts: {},
      decisions: [],
      now: T0 + MIN,
    }),
  ).toEqual([['pull request open under a minute']])
})

test('the moment a pull request first reads ready is kept for its commit', () => {
  const none = {}
  const at = (isReady: boolean, hasFailed: boolean, headOid = 'aaa111') => ({ isReady, hasFailed, headOid })
  const ready = noteReady(none, 'alpha#2', at(true, false), T0)

  expect(ready).toEqual({ 'alpha#2': { readyAt: T0, rounds: 0, headOid: 'aaa111' } })
  // Still ready later: the first moment stays, and nothing changes.
  expect(noteReady(ready, 'alpha#2', at(true, false), T0 + MIN)).toBe(ready)
  // A part that is only missing (not looked up yet after a restart) is no
  // reason to forget: the commit is the same.
  expect(noteReady(ready, 'alpha#2', at(false, false), T0 + MIN)).toBe(ready)
  // A part that failed is.
  expect(noteReady(ready, 'alpha#2', at(false, true), T0 + MIN)).toEqual({
    'alpha#2': { readyAt: null, rounds: 0, headOid: 'aaa111' },
  })
  // So is a new commit: not ready yet, or ready again from now on.
  expect(noteReady(ready, 'alpha#2', at(false, false, 'bbb222'), T0 + MIN)).toEqual({
    'alpha#2': { readyAt: null, rounds: 0, headOid: 'bbb222' },
  })
  expect(noteReady(ready, 'alpha#2', at(true, false, 'bbb222'), T0 + MIN)).toEqual({
    'alpha#2': { readyAt: T0 + MIN, rounds: 0, headOid: 'bbb222' },
  })
  // Never ready and not ready now: no entry is made.
  expect(noteReady(none, 'alpha#2', at(false, true), T0)).toBe(none)
  // The rounds stay through all of it.
  expect(noteReady({ 'alpha#2': { readyAt: null, rounds: 3 } }, 'alpha#2', at(true, false), T0)['alpha#2']?.rounds).toBe(3)
})

test('a review counts one round per commit it was made for', () => {
  const once = noteRound({}, 'alpha#2', 'aaa1111')

  expect(once).toEqual({ 'alpha#2': { readyAt: null, rounds: 1, reviewedOid: 'aaa1111' } })
  // The same result reported again for the same commit is no new round,
  // however long the commit was written.
  expect(noteRound(once, 'alpha#2', 'aaa1111')).toBe(once)
  expect(noteRound(once, 'alpha#2', 'AAA1111fffffff')).toBe(once)
  expect(noteRound({ 'alpha#2': { readyAt: T0, rounds: 1, headOid: 'x', reviewedOid: 'aaa1111' } }, 'alpha#2', 'bbb2222')).toEqual({
    'alpha#2': { readyAt: T0, rounds: 2, headOid: 'x', reviewedOid: 'bbb2222' },
  })
})

test('stored facts are checked, and only the newest 400 pull requests are kept', () => {
  expect(
    restoreFacts({
      'alpha#2': { readyAt: T0, rounds: 2 },
      'alpha#3': { readyAt: null, rounds: 0 },
      // The commits are kept when they are short texts, and left out otherwise.
      'alpha#7': { readyAt: null, rounds: 1, headOid: 'aaa111', reviewedOid: 'bbb2222', other: 'x' },
      'alpha#8': { readyAt: null, rounds: 1, headOid: 7, reviewedOid: 'x'.repeat(65) },
      // Not facts: a text, a negative count, half a round, a time that is none.
      'alpha#4': 'x',
      'alpha#5': { readyAt: null, rounds: -1 },
      'alpha#9': { readyAt: null, rounds: 1.5 },
      'alpha#6': { readyAt: 'soon', rounds: 1 },
    }),
  ).toEqual({
    'alpha#2': { readyAt: T0, rounds: 2 },
    'alpha#3': { readyAt: null, rounds: 0 },
    'alpha#7': { readyAt: null, rounds: 1, headOid: 'aaa111', reviewedOid: 'bbb2222' },
    'alpha#8': { readyAt: null, rounds: 1 },
  })
  expect(restoreFacts(null)).toEqual({})
  expect(restoreFacts([1])).toEqual({})

  const many = Object.fromEntries(Array.from({ length: 410 }, (_, index) => [`alpha#${index}`, { readyAt: null, rounds: 1 }]))
  const kept = Object.keys(restoreFacts(many))
  expect(kept.length).toBe(400)
  expect(kept[0]).toBe('alpha#10')
})

test("a project's totals: all its tokens, and since when they are counted", () => {
  const buckets = [
    [T0, 0, 100, 1000, 10],
    [T0 + 26 * 60 * MIN, 0, 200, 2000, 20],
  ]

  expect(totalsOf(buckets, T0 + 50 * 60 * MIN)).toEqual({
    tokens: 'out 300 · new in 30 · cached 3k',
    since: '2 d 2 h',
  })
  expect(totalsOf([], T0)).toEqual(null)
})

test('a week starts on Monday at midnight by the clock of the PC', () => {
  // T0 is Saturday 2026-11-14, 10:00 UTC. Its week began on Monday the 9th.
  expect(weekStart(T0, 0)).toBe(Date.parse('2026-11-09T00:00:00Z'))
  // One hour ahead of UTC (an offset of -60): midnight there is 23:00 UTC.
  expect(weekStart(T0, -60)).toBe(Date.parse('2026-11-08T23:00:00Z'))
  // Monday 00:30 there is still Sunday in UTC, and already the new week.
  expect(weekStart(Date.parse('2026-11-15T23:30:00Z'), -60)).toBe(Date.parse('2026-11-15T23:00:00Z'))
  // Five hours behind UTC, Monday 02:00 UTC is still Sunday evening there.
  expect(weekStart(Date.parse('2026-11-16T02:00:00Z'), 300)).toBe(Date.parse('2026-11-09T05:00:00Z'))
})

test('the tokens of this week and of the week before are summed apart', () => {
  const monday = Date.parse('2026-11-09T00:00:00Z')
  const buckets = [
    [monday - 8 * 24 * 60 * MIN, 1, 1, 1, 1], // older than last week
    [monday - 7 * 24 * 60 * MIN, 0, 10, 100, 1], // last week's first bucket
    [monday - BUCKET, 0, 20, 200, 2],
    [monday, 5, 300, 3000, 30],
    [T0, 5, 400, 4000, 40],
  ]

  expect(weeksOf(buckets, T0, 0)).toEqual({
    now: { input: 10, output: 700, cacheRead: 7000, cacheWrite: 70 },
    last: { input: 0, output: 30, cacheRead: 300, cacheWrite: 3 },
  })
  expect(weeksOf([], T0, 0)).toEqual({
    now: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    last: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  })
})

test('a week reads as one line for a window and as a tile for the board', () => {
  const now = { input: 2_000_000, output: 1_500_000, cacheRead: 300_000_000, cacheWrite: 7_000_000 }
  const last = { input: 0, output: 900_000, cacheRead: 80_000_000, cacheWrite: 4_100_000 }
  const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

  expect(weekLine({ now, last })).toBe(
    'This week: out 1.5M · new in 9M · cached 300M. Last week: out 900k · new in 4.1M · cached 80M.',
  )
  expect(weekLine({ now, last: none })).toBe('This week: out 1.5M · new in 9M · cached 300M.')
  expect(weekLine({ now: none, last })).toBe(
    'This week: nothing yet. Last week: out 900k · new in 4.1M · cached 80M.',
  )
  expect(weekLine({ now: none, last: none })).toBe(null)

  // The tile's figure is what was written and read for the first time; what
  // came from the cache stands beside it.
  expect(weekTile({ now, last })).toEqual({ value: '11M', sub: 'cached 300M · last week 5M' })
  expect(weekTile({ now, last: none })).toEqual({ value: '11M', sub: 'cached 300M' })
  expect(weekTile({ now: none, last: none })).toEqual({ value: '0', sub: 'nothing counted yet' })
  // A first week without the cache is counted all the same.
  expect(weekTile({ now: { ...now, cacheRead: 0 }, last: none })).toEqual({ value: '11M', sub: 'nothing from the cache' })
  expect(weekTile({ now: none, last })).toEqual({ value: '0', sub: 'last week 5M' })
  expect(addTokens(now, last)).toEqual({
    input: 2_000_000,
    output: 2_400_000,
    cacheRead: 380_000_000,
    cacheWrite: 11_100_000,
  })
})

test("a project's week in numbers: steps finished, the time between them, the waiting for the user and what its sessions wrote", () => {
  const HOUR = 60 * MIN
  // T0 is Saturday; its week began on Monday the 9th at midnight UTC.
  const monday = Date.parse('2026-11-09T00:00:00Z')
  const iso = (at: number): string => new Date(at).toISOString()
  const history: HistoryLine[] = [
    { at: monday + 30 * HOUR, kind: 'step', text: 'third' },
    { at: monday + 28 * HOUR, kind: 'note', text: 'a note' },
    { at: monday + 26 * HOUR, kind: 'step', text: 'second' },
    // From last week: the span up to the next step counts from Monday on.
    { at: monday - 2 * HOUR, kind: 'step', text: 'first' },
  ]
  const input = {
    repo: 'alpha',
    history,
    // Last week's bucket is left out; this week's output is 2k.
    buckets: [
      [monday - HOUR, 0, 999, 0, 0],
      [monday + HOUR, 10, 1500, 70, 5],
      [monday + 2 * HOUR, 0, 500, 0, 0],
    ],
    // Ready an hour before its merge.
    prs: [pull(2, iso(monday + 20 * HOUR), iso(monday + 30 * HOUR))],
    facts: { 'alpha#2': { readyAt: monday + 29 * HOUR, rounds: 1 } } as Record<string, PrFacts>,
    decisions: [
      // An hour this week.
      decision(monday + 27 * HOUR, monday + 28 * HOUR),
      // Asked last week, answered one hour into this one.
      decision(monday - 5 * HOUR, monday + HOUR),
      // Another project's question says nothing about this one.
      decision(monday + 2 * HOUR, monday + 9 * HOUR, 'beta'),
    ],
    now: T0,
    offsetMinutes: 0,
  }

  // 26 h up to the second step and 4 h to the third; 1 + 1 + 1 h of waiting.
  expect(weekNumbers(input)).toEqual({ steps: 2, worked: '1 d 6 h', waited: '3 h', out: '2k' })
  // A question still open waits up to now.
  expect(
    weekNumbers({ ...input, history: [], prs: [], buckets: [], decisions: [decision(T0 - 2 * HOUR, null)] }),
  ).toEqual({ steps: 0, worked: null, waited: '2 h', out: null })
  // A week that holds nothing has no numbers.
  expect(weekNumbers({ ...input, history: [], prs: [], buckets: [], decisions: [], facts: {} })).toBe(null)
})
