// The numbers in a project's window: how long things took and how many
// tokens the project's sessions used meanwhile. The token counts come from
// `usage.json` in the project's folder, which server/usage.mjs writes from
// the sessions' transcripts as five-minute buckets. Pure rules here: reading
// that file, summing a span, and the words for a count and for a time.

import type { Buckets, ClassifiedStep, Decision, HistoryLine, Pr, PrFacts } from '../types'


export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number }

// About three months of five-minute buckets in use around the clock.
const MAX_BUCKETS = 30_000
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const isBucket = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length === 5 &&
  value.every(one => typeof one === 'number' && Number.isFinite(one) && one >= 0)

// Never throws: the file is written by another program and can be half
// there. What is no bucket is left out.
export const parseUsage = (fileText: string): Buckets => {
  let value: unknown
  try {
    value = JSON.parse(fileText)
  } catch {
    return []
  }
  const buckets =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as { buckets?: unknown }).buckets
      : null

  return (Array.isArray(buckets) ? buckets : [])
    .filter(isBucket)
    .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0))
    .slice(-MAX_BUCKETS)
}

// The tokens of the buckets that start at `from` or later and before `to`;
// null leaves that side open.
export const tokensOf = (buckets: Buckets, from: number | null, to: number | null): Tokens => {
  const sum: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const [at = 0, input = 0, output = 0, cacheRead = 0, cacheWrite = 0] of buckets) {
    if ((from !== null && at < from) || (to !== null && at >= to)) continue

    sum.input += input
    sum.output += output
    sum.cacheRead += cacheRead
    sum.cacheWrite += cacheWrite
  }

  return sum
}

const UNITS = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'k'],
] as const

// A count in two figures: 950, 85k, 1.3M, 40M, 1.2B.
const short = (count: number): string => {
  for (const [index, [size, unit]] of UNITS.entries()) {
    if (count < size) {
      // What would read as a thousand of the unit below is one of this one.
      if (Math.round(count / (UNITS[index + 1]?.[0] ?? 1)) >= 1000) return `1${unit}`
      continue
    }

    const value = count / size

    return `${value < 10 ? value.toFixed(1).replace(/\.0$/, '') : Math.round(value)}${unit}`
  }

  return String(Math.round(count))
}

// Three figures say what a span cost: what the model wrote, what it read
// for the first time (plain input and what went into the cache), and what
// it read again from the cache. null when nothing was counted. view.ts
// (splitStats) tells token figures from the other phrases by the "out " they
// start with.
export const tokenWords = (tokens: Tokens): string | null =>
  tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite === 0
    ? null
    : `out ${short(tokens.output)} · new in ${short(tokens.input + tokens.cacheWrite)} · cached ${short(tokens.cacheRead)}`

// A span of time in its two largest units.
export const spanWords = (ms: number): string => {
  if (ms < MINUTE) return 'under a minute'

  const days = Math.floor(ms / DAY)
  const hours = Math.floor((ms % DAY) / HOUR)
  const minutes = Math.floor((ms % HOUR) / MINUTE)
  const parts =
    days > 0
      ? [`${days} d`, hours > 0 ? `${hours} h` : '']
      : hours > 0
        ? [`${hours} h`, minutes > 0 ? `${minutes} min` : '']
        : [`${minutes} min`]

  return parts.filter(part => part !== '').join(' ')
}

// For each history line, newest first as the window shows them: a finished
// step says how long it took since the step before it, and the tokens used
// in between. Other lines, and the oldest step that is loaded, say nothing.
export const entryStats = (
  lines: HistoryLine[],
  buckets: Buckets,
): { took: string | null; tokens: string | null }[] =>
  lines.map((line, index) => {
    const before = line.kind === 'step' ? lines.slice(index + 1).find(one => one.kind === 'step') : undefined
    if (before === undefined) return { took: null, tokens: null }

    return {
      took: spanWords(line.at - before.at),
      tokens: tokenWords(tokensOf(buckets, before.at, line.at)),
    }
  })

// How much of the span from `from` to `to` the stretches cover, each cut to
// the span, and time that two of them share counted once.
const unionWithin = (stretches: [number, number][], from: number, to: number): number => {
  const cut = stretches
    .map(([start, end]) => [Math.max(start, from), Math.min(end, to)] as [number, number])
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0])
  let sum = 0
  let covered = from
  for (const [start, end] of cut) {
    if (end <= covered) continue

    sum += end - Math.max(start, covered)
    covered = end
  }

  return sum
}

const timeOf = (text: string | null): number | null => {
  const at = text === null ? Number.NaN : Date.parse(text)

  return Number.isFinite(at) ? at : null
}

// For each step of a project's plan: a few short phrases on what it took,
// or null for a step without a pull request that is open or merged. A step
// runs from the merge of the step before it (the last merge of one of the
// plan's pull requests before its own was opened) to its own merge, or to
// now while its pull request is open. The user's part of that is the time
// its pull request stood ready, and the time the project's decisions stood
// unanswered.
export const phaseStats = (input: {
  repo: string
  steps: ClassifiedStep[]
  prs: Pr[]
  buckets: Buckets
  facts: Record<string, PrFacts>
  decisions: Decision[]
  now: number
}): (string[] | null)[] => {
  const pullOf = (step: ClassifiedStep): Pr | undefined =>
    step.pr === null ? undefined : input.prs.find(pr => pr.number === step.pr && pr.state !== 'CLOSED')
  const merges = input.steps
    .map(step => pullOf(step))
    .map(pr => ({ number: pr?.number ?? null, at: timeOf(pr?.mergedAt ?? null) }))
    .filter((one): one is { number: number; at: number } => one.number !== null && one.at !== null)

  return input.steps.map(step => {
    const pr = pullOf(step)
    const opened = pr === undefined ? null : timeOf(pr.createdAt)
    if (pr === undefined || opened === null) return null

    const merged = timeOf(pr.mergedAt)
    const end = merged ?? input.now
    const before = merges.filter(one => one.number !== pr.number && one.at <= opened).map(one => one.at)
    const start = before.length === 0 ? null : Math.max(...before)
    const from = start ?? opened
    const fact = input.facts[`${input.repo}#${pr.number}`]
    // The stretches the work stood still for the user: the pull request
    // ready, and each of the project's questions unanswered.
    const waits: [number, number][] = [
      ...(fact === undefined || fact.readyAt === null ? [] : [[fact.readyAt, end] as [number, number]]),
      ...input.decisions
        .filter(one => one.project === input.repo)
        .map(one => [one.askedAt, one.answeredAt ?? input.now] as [number, number]),
    ]
    const waited = unionWithin(waits, from, end)
    const rounds = fact?.rounds ?? 0
    const tokens = tokenWords(tokensOf(input.buckets, from, end))

    // view.ts (splitStats) sorts these phrases by their words: "took" and
    // "so far" are the time, "review round" the rounds, "out " the tokens.
    // A change of wording here must change it there too.
    return [
      ...(start === null ? [] : [merged === null ? `${spanWords(end - start)} so far` : `took ${spanWords(end - start)}`]),
      `pull request open ${spanWords(end - opened)}`,
      ...(waited > 0 ? [`waited for you ${spanWords(waited)}`] : []),
      ...(rounds > 0 ? [`${rounds} review ${rounds === 1 ? 'round' : 'rounds'}`] : []),
      ...(tokens === null ? [] : [tokens]),
    ]
  })
}

// Keeps the moment a pull request first read ready at its commit. It is
// forgotten when a part of the ready check failed, and with a new commit; a
// part that is only missing (not looked up yet after a restart) forgets
// nothing. Returns the same object when nothing changes, so the caller
// knows whether to save.
export const noteReady = (
  facts: Record<string, PrFacts>,
  key: string,
  seen: { isReady: boolean; hasFailed: boolean; headOid: string },
  now: number,
): Record<string, PrFacts> => {
  const held = facts[key]
  const isNewCommit = held?.headOid !== undefined && held.headOid !== seen.headOid
  const before = held === undefined || isNewCommit ? null : held.readyAt
  const readyAt = seen.isReady ? (before ?? now) : seen.hasFailed ? null : before
  if (held === undefined && readyAt === null) return facts
  if (held !== undefined && held.readyAt === readyAt && held.headOid === seen.headOid) return facts

  return { ...facts, [key]: { ...held, readyAt, rounds: held?.rounds ?? 0, headOid: seen.headOid } }
}

// One more review round of a pull request: one per commit a review was
// reported for, so the same result reported twice counts once. Returns the
// same object when nothing changes.
export const noteRound = (facts: Record<string, PrFacts>, key: string, commit: string): Record<string, PrFacts> => {
  const held = facts[key]
  const reviewedOid = commit.slice(0, 7).toLowerCase()
  if (held?.reviewedOid === reviewedOid) return facts

  return {
    ...facts,
    [key]: { ...held, readyAt: held?.readyAt ?? null, rounds: (held?.rounds ?? 0) + 1, reviewedOid },
  }
}

const FACTS_KEPT = 400
const isOid = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 64

// What the store holds, checked: anything that is no fact is dropped, and
// only the pull requests noted last are kept.
export const restoreFacts = (value: unknown): Record<string, PrFacts> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}

  const kept = Object.entries(value).filter((entry): entry is [string, PrFacts] => {
    const one = entry[1] as { readyAt?: unknown; rounds?: unknown } | null

    return (
      typeof one === 'object' &&
      one !== null &&
      (one.readyAt === null || (typeof one.readyAt === 'number' && Number.isFinite(one.readyAt))) &&
      typeof one.rounds === 'number' &&
      Number.isInteger(one.rounds) &&
      one.rounds >= 0
    )
  })

  return Object.fromEntries(
    kept.slice(-FACTS_KEPT).map(([key, one]) => [
      key,
      {
        readyAt: one.readyAt,
        rounds: one.rounds,
        ...(isOid(one.headOid) ? { headOid: one.headOid } : {}),
        ...(isOid(one.reviewedOid) ? { reviewedOid: one.reviewedOid } : {}),
      },
    ]),
  )
}

// All of a project's tokens, and for how long they have been counted; null
// when nothing is counted yet.
export const totalsOf = (buckets: Buckets, now: number): { tokens: string; since: string } | null => {
  const first = buckets[0]?.[0]
  const tokens = tokenWords(tokensOf(buckets, null, null))

  return first === undefined || tokens === null ? null : { tokens, since: spanWords(now - first) }
}

const WEEK = 7 * DAY
// 1970-01-05, the first Monday the clock knows.
const FIRST_MONDAY = 4 * DAY

// When the week of `now` began: Monday 00:00 by the PC's clock.
// `offsetMinutes` is what Date#getTimezoneOffset gives, UTC minus local time.
export const weekStart = (now: number, offsetMinutes: number): number => {
  const local = now - offsetMinutes * MINUTE
  const into = (((local - FIRST_MONDAY) % WEEK) + WEEK) % WEEK

  return local - into + offsetMinutes * MINUTE
}

export type Weeks = { now: Tokens; last: Tokens }

// The tokens since Monday, and those of the seven days before it. The offset
// of now is used for both, so a week with a clock change is an hour off.
export const weeksOf = (buckets: Buckets, now: number, offsetMinutes: number): Weeks => {
  const start = weekStart(now, offsetMinutes)

  return { now: tokensOf(buckets, start, null), last: tokensOf(buckets, start - WEEK, start) }
}

export type WeekNumbers = { steps: number; worked: string | null; waited: string | null; out: string | null }

// A project's week for the first line of its window's history: the steps
// its session finished, the time between them, the time the project stood
// still for the user (as a step's "waited for you" counts it), and what its
// sessions wrote. null when the week holds none of it.
export const weekNumbers = (input: {
  repo: string
  history: HistoryLine[]
  buckets: Buckets
  prs: Pr[]
  facts: Record<string, PrFacts>
  decisions: Decision[]
  now: number
  offsetMinutes: number
}): WeekNumbers | null => {
  const start = weekStart(input.now, input.offsetMinutes)
  const finished = input.history.filter(line => line.kind === 'step').sort((a, b) => a.at - b.at)
  // The span from each step to the next; one that began last week counts from Monday.
  const spans = finished.slice(1).map((line, index): [number, number] => [finished[index]?.at ?? line.at, line.at])
  const steps = finished.filter(line => line.at >= start && line.at <= input.now).length
  const workedMs = unionWithin(spans, start, input.now)
  const waits: [number, number][] = [
    ...input.prs.flatMap((pr): [number, number][] => {
      const readyAt = input.facts[`${input.repo}#${pr.number}`]?.readyAt ?? null
      if (pr.state === 'CLOSED' || readyAt === null) return []

      return [[readyAt, timeOf(pr.mergedAt) ?? input.now]]
    }),
    ...input.decisions
      .filter(one => one.project === input.repo)
      .map((one): [number, number] => [one.askedAt, one.answeredAt ?? input.now]),
  ]
  const waitedMs = unionWithin(waits, start, input.now)
  const out = tokensOf(input.buckets, start, null).output
  if (steps === 0 && workedMs === 0 && waitedMs === 0 && out === 0) return null

  return {
    steps,
    worked: workedMs > 0 ? spanWords(workedMs) : null,
    waited: waitedMs > 0 ? spanWords(waitedMs) : null,
    out: out > 0 ? short(out) : null,
  }
}

export const addTokens = (a: Tokens, b: Tokens): Tokens => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
})

// A project's week in its window; null when neither week holds anything.
export const weekLine = (weeks: Weeks): string | null => {
  const now = tokenWords(weeks.now)
  const last = tokenWords(weeks.last)
  if (now === null && last === null) return null

  return [`This week: ${now ?? 'nothing yet'}.`, ...(last === null ? [] : [`Last week: ${last}.`])].join(' ')
}

// What was written and what was read for the first time: the part of a
// week that is new work. What came from the cache is told beside it.
const fresh = (tokens: Tokens): number => tokens.input + tokens.output + tokens.cacheWrite

// The board's tile for the week: one figure, and beside it the cache and
// the week before.
export const weekTile = (weeks: Weeks): { value: string; sub: string } => {
  const parts = [
    ...(weeks.now.cacheRead > 0 ? [`cached ${short(weeks.now.cacheRead)}`] : []),
    ...(fresh(weeks.last) > 0 ? [`last week ${short(fresh(weeks.last))}`] : []),
  ]

  return {
    value: short(fresh(weeks.now)),
    sub: parts.join(' · ') || (fresh(weeks.now) > 0 ? 'nothing from the cache' : 'nothing counted yet'),
  }
}
