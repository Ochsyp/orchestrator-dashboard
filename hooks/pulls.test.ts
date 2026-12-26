import { expect, test } from 'claude-code/testing'

import { fetchAll } from './github'
import type { Run } from './github'
import { classify } from './plan'
import type { Plan, RepoData } from './plan'
import { readOlder, restoreHistories } from './pulls'
import type { Histories } from './pulls'

const PLAN: Plan = { owner: 'o', clones: 'C:/clones', projects: [{ repo: 'a', steps: [] }] }

type Pull = {
  number: number
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  headRefName: string
  updatedAt: string
  createdAt: string
}

const at = (minute: number): string => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString().replace('.000Z', 'Z')

// This many merged pull requests, numbered from 1 in the order they were
// made; each on a branch of its own.
const merged = (count: number): Pull[] =>
  Array.from({ length: count }, (_, index) => ({
    number: index + 1,
    state: 'MERGED',
    headRefName: `fix/${index + 1}-x`,
    createdAt: at(index + 1),
    updatedAt: at(index + 1),
  }))

// A GitHub that answers the dashboard's queries for one repository from a
// list of pull requests, page by page, as the real one does.
const github = (pulls: Pull[]) => {
  const state = {
    pulls,
    queries: [] as string[],
    // Whether a call for this query fails.
    fails: (_: string): boolean => false,
    // What GitHub's answer to a query is turned into before it is read.
    changes: (answer: string, _: string): string => answer,
  }
  const listOf = (query: string, name: string): unknown => {
    const part = query.slice(query.indexOf(`${name}: pullRequests(`))
    const args = part.slice(0, part.indexOf(') {'))
    const size = Number(/first: (\d+)/.exec(args)?.[1])
    const field = args.includes('UPDATED_AT') ? 'updatedAt' : 'createdAt'
    const sign = args.includes('direction: ASC') ? 1 : -1
    const wanted = state.pulls
      .filter(one => one.state === (args.includes('MERGED') ? 'MERGED' : 'OPEN'))
      .sort((x, y) => sign * (x[field].localeCompare(y[field]) || x.number - y.number))
    const after = /after: "(\d+)"/.exec(args)?.[1]
    const from = after === undefined ? 0 : wanted.findIndex(one => String(one.number) === after) + 1
    const nodes = wanted.slice(from, from + size)

    return {
      pageInfo: { hasNextPage: from + size < wanted.length, endCursor: String(nodes.at(-1)?.number ?? '') },
      nodes: nodes.map(one => ({ ...one, title: `t${one.number}`, mergedAt: one.state === 'MERGED' ? one.updatedAt : null })),
    }
  }
  const run: Run = async argv => {
    const query = String(argv.at(-1))
    state.queries.push(query)
    if (state.fails(query)) return { exitCode: 1, stdout: '' }
    const isFirst = query.includes('r0: ')
    const data = isFirst
      ? { r0: { mergedPulls: listOf(query, 'mergedPulls'), openPulls: listOf(query, 'openPulls'), refs: { nodes: [] }, releases: { nodes: [] } } }
      : { p0: { mergedPulls: listOf(query, 'mergedPulls') } }

    return { exitCode: 0, stdout: state.changes(JSON.stringify({ data }), query) }
  }

  return Object.assign(state, { run })
}

type Read = { repos: Record<string, RepoData>; held: Histories }
const NOTHING: Read = { repos: {}, held: {} }

const read = async (hub: ReturnType<typeof github>, before: Read = NOTHING): Promise<Read> =>
  readOlder(hub.run, PLAN.owner, await fetchAll(hub.run, PLAN), before.held, before.repos)

const numbers = (got: Read): number[] => got.repos.a?.prs.map(one => one.number) ?? []
const countDown = (from: number): number[] => Array.from({ length: from }, (_, index) => from - index)
const stateOf = (got: Read, branch: string, repo: Partial<RepoData> = {}) =>
  classify([{ name: 'Step', branch }], { ...(got.repos.a as RepoData), ...repo })[0]?.state
const isOlder = (query: string): boolean => query.includes('p0: ')

test('up to a hundred merged pull requests take one call, and nothing is stored', async () => {
  const hub = github(merged(100))
  const got = await read(hub)

  expect(numbers(got)).toEqual(countDown(100))
  expect(got.repos.a?.older).toBeUndefined()
  expect(got.held).toEqual({})
  expect(hub.queries.length).toBe(1)
})

for (const count of [101, 109, 250, 420]) {
  test(`all of ${count} merged pull requests count, and later reads take one call again`, async () => {
    const hub = github(merged(count))
    const got = await read(hub)

    expect(numbers(got)).toEqual(countDown(count))
    expect(stateOf(got, 'fix/1-')).toBe('done')
    expect(got.repos.a?.older).toBeUndefined()

    hub.queries.length = 0
    const next = await read(hub, got)
    expect(hub.queries.length).toBe(1)
    expect(numbers(next)).toEqual(countDown(count))
  })
}

test('a step merged on the third page is done, and shows its pull request', async () => {
  const hub = github(merged(250))
  const got = await read(hub)

  expect(classify([{ name: 'Step', branch: 'fix/20-' }], got.repos.a as RepoData)[0]).toMatchObject({ state: 'done', pr: 20 })
})

test('an old pull request merged only now counts at the next read, with one call', async () => {
  const pulls = merged(250)
  const old = pulls[4] as Pull
  old.state = 'OPEN'
  const hub = github(pulls)
  const got = await read(hub)
  // Open, although 245 newer ones were made since.
  expect(got.repos.a?.prs.find(one => one.number === 5)?.state).toBe('OPEN')
  expect(stateOf(got, 'fix/5-')).toBe('active')

  old.state = 'MERGED'
  old.updatedAt = at(9000)
  hub.queries.length = 0
  const next = await read(hub, got)

  expect(stateOf(next, 'fix/5-')).toBe('done')
  expect(numbers(next)).toEqual(countDown(250))
  expect(hub.queries.length).toBe(1)
})

test('a branch name used again stays done, whatever became of the newer pull request', async () => {
  const pulls = merged(250)
  const again: Pull = { number: 251, state: 'OPEN', headRefName: 'fix/3-x', createdAt: at(300), updatedAt: at(300) }
  const hub = github([...pulls, again])
  const open = await read(hub)
  // Both are known by their number; the open one is the one that is shown.
  expect(open.repos.a?.prs.filter(one => one.headRefName === 'fix/3-x').map(one => one.number)).toEqual([251, 3])
  expect(classify([{ name: 'Step', branch: 'fix/3-' }], open.repos.a as RepoData)[0]).toMatchObject({ state: 'done', pr: 251 })

  again.state = 'CLOSED'
  const closed = await read(hub, open)
  expect(classify([{ name: 'Step', branch: 'fix/3-' }], closed.repos.a as RepoData)[0]).toMatchObject({ state: 'done', pr: 3 })

  again.state = 'MERGED'
  again.updatedAt = at(9000)
  const both = await read(hub, closed)
  expect(both.repos.a?.prs.filter(one => one.headRefName === 'fix/3-x').map(one => one.number)).toEqual([251, 3])
})

test('a second page that fails is said, what was known stays, and the next read goes on', async () => {
  const pulls = merged(100)
  const hub = github(pulls)
  const small = await read(hub)
  // One more, and the oldest falls off the first page just when GitHub fails.
  hub.pulls = merged(101)
  hub.fails = isOlder
  const missed = await read(hub, small)

  expect(missed.repos.a?.older).toBe('failed')
  expect(missed.repos.a?.error).toBe(false)
  expect(numbers(missed)).toEqual(countDown(101))
  expect(stateOf(missed, 'fix/1-')).toBe('done')

  // Without anything known from before, what was read is shown, and said to be a part.
  const bare = await read(hub)
  expect(bare.repos.a?.older).toBe('failed')
  expect(numbers(bare)).toEqual(countDown(101).slice(0, 100))

  hub.fails = () => false
  const next = await read(hub, bare)
  expect(next.repos.a?.older).toBeUndefined()
  expect(numbers(next)).toEqual(countDown(101))
})

test('a read that fails halfway goes on at the page it stopped at', async () => {
  const hub = github(merged(420))
  hub.fails = query => query.includes('after: "200"')
  const missed = await read(hub)
  expect(missed.repos.a?.older).toBe('failed')

  hub.fails = () => false
  hub.queries.length = 0
  const next = await read(hub, missed)

  expect(numbers(next)).toEqual(countDown(420))
  expect(hub.queries.filter(isOlder)[0]).toContain('after: "200"')
})

test('a very long history is read over several refreshes, and says so until it is whole', async () => {
  const hub = github(merged(1250))
  let got = await read(hub)
  // The first call and five pages of older ones.
  expect(hub.queries.length).toBe(6)
  expect(got.repos.a?.older).toBe('reading')
  got = await read(hub, got)
  expect(got.repos.a?.older).toBe('reading')
  got = await read(hub, got)

  expect(got.repos.a?.older).toBeUndefined()
  expect(numbers(got)).toEqual(countDown(1250))
})

test('a stored state is used after a restart, with one call', async () => {
  const hub = github(merged(250))
  const stored = JSON.parse(JSON.stringify((await read(hub)).held)) as unknown
  hub.pulls = merged(253)
  hub.queries.length = 0

  const got = await read(hub, { repos: {}, held: restoreHistories(stored) })

  expect(hub.queries.length).toBe(1)
  expect(numbers(got)).toEqual(countDown(253))
  expect(got.repos.a?.older).toBeUndefined()
})

test('more merges than one page while the app was closed are found', async () => {
  const hub = github(merged(250))
  const stored = JSON.parse(JSON.stringify((await read(hub)).held)) as unknown
  hub.pulls = merged(480)

  const held = restoreHistories(stored)
  hub.fails = isOlder
  const missed = await read(hub, { repos: {}, held })
  // The gap is said, and what the store knew still counts.
  expect(missed.repos.a?.older).toBe('failed')
  expect(stateOf(missed, 'fix/1-')).toBe('done')

  hub.fails = () => false
  const got = await read(hub, missed)
  expect(numbers(got)).toEqual(countDown(480))
  expect(got.repos.a?.older).toBeUndefined()
})

test('a merge while the older pages are read is not lost', async () => {
  const pulls = merged(1250)
  const old = pulls[2] as Pull
  old.state = 'OPEN'
  const hub = github(pulls)
  let got = await read(hub)
  // The pages with its number are read by now, without it.
  old.state = 'MERGED'
  old.updatedAt = at(9000)
  got = await read(hub, got)
  got = await read(hub, got)

  expect(got.repos.a?.older).toBeUndefined()
  expect(numbers(got)).toEqual(countDown(1250))
})

test('pull requests that all changed in the same second do not start the reading over each time', async () => {
  const hub = github(merged(250).map(one => ({ ...one, updatedAt: at(1) })))
  const got = await read(hub)
  expect(numbers(got)).toEqual(countDown(250))

  hub.queries.length = 0
  await read(hub, got)
  expect(hub.queries.length).toBe(1)
})

test('an older page with an entry that cannot be read counts as not read, and is asked again', async () => {
  const hub = github(merged(250))
  hub.changes = (answer, query) => (isOlder(query) ? answer.replace(/\{"number":1,[^}]*\}/, 'null') : answer)
  const missed = await read(hub)
  expect(missed.repos.a?.older).toBe('failed')

  hub.changes = answer => answer
  const next = await read(hub, missed)
  expect(numbers(next)).toEqual(countDown(250))
  expect(next.repos.a?.older).toBeUndefined()
})

test('a pull request merged between the first call and the older pages is listed once, as merged', async () => {
  const pulls = merged(250)
  const old = pulls[2] as Pull
  old.state = 'OPEN'
  const hub = github(pulls)
  hub.changes = answer => {
    old.state = 'MERGED'

    return answer
  }
  const got = await read(hub)

  expect(got.repos.a?.prs.filter(one => one.number === 3).map(one => one.state)).toEqual(['MERGED'])
})

test('a page that does not say how far back it reaches is not taken for joined', async () => {
  const hub = github(merged(250))
  const got = await read(hub)
  hub.pulls = merged(480)
  // The last entry of the minute's page, without its last change.
  hub.changes = (answer, query) => (isOlder(query) ? answer : answer.replace(/("number":381,.*?)"updatedAt":"[^"]*"/, '$1"updatedAt":null'))
  const next = await read(hub, got)

  expect(numbers(next)).toEqual(countDown(480))
})

test('a first read that fails keeps what is stored', async () => {
  const hub = github(merged(250))
  const got = await read(hub)
  hub.fails = () => true
  const missed = await read(hub, got)

  expect(missed.repos.a?.error).toBe(true)
  expect(missed.held).toEqual(got.held)
})

test('what is stored of a project that left the plan, or of another owner, is dropped', async () => {
  const hub = github(merged(250))
  const got = await read(hub)
  const own = Object.values(got.held)[0]

  const next = await read(hub, { repos: {}, held: { ...got.held, 'o/gone': own, 'other/a': own } as Histories })
  expect(Object.keys(next.held)).toEqual(['o/a'])
})

test('a store from the version before holds nothing, and everything is read', async () => {
  expect(restoreHistories(undefined)).toEqual({})
  const got = await read(github(merged(250)), { repos: {}, held: restoreHistories(undefined) })

  expect(numbers(got)).toEqual(countDown(250))
})

test('a damaged store never stops the board, and is read again', async () => {
  const pull = { number: 1, title: 't', headRefName: 'fix/1-x', mergedAt: at(1), createdAt: at(1) }
  for (const bad of [null, 7, 'x', [], { 'o/a': null }, { 'o/a': { pulls: 7 } }, { 'o/a': { pulls: [pull], newest: 7, isWhole: true } }]) {
    expect(restoreHistories(bad)).toEqual({})
  }
  // One broken entry: the rest is kept, and the whole list is read once more.
  const restored = restoreHistories({
    'o/a': { pulls: [pull, { ...pull, number: 'two' }, null], newest: at(1), after: 'c', isWhole: true },
  })
  expect(restored).toEqual({ 'o/a': { pulls: [pull], newest: at(1), after: null, isWhole: false } })

  const got = await read(github(merged(250)), { repos: {}, held: restored })
  expect(numbers(got)).toEqual(countDown(250))
})
