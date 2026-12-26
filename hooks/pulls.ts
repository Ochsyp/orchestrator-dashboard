// Every merged pull request of a repository, however many it has.
//
// The minute's query (github.ts) lists the newest hundred by their last
// change. Where there are more, the older ones are read here, page by page,
// and kept: a merged pull request stays merged. From then on the minute's
// query is enough. Whatever is merged later, however old the pull request,
// has just changed and so stands on its page.

import type { MergedPull, Plan, Pr, RepoData } from '../types'
import { MERGED_FIELDS, mergedOf, newestFirst, readPages } from './github'
import type { FreshRepo, MergedPage, Run } from './github'
import { isObject } from './util'

// What is known of a repository with more than one page of merged pull
// requests.
export type PullHistory = {
  pulls: MergedPull[]
  // The last change of the newest one at the last read. A page that reaches
  // back to before it leaves no gap.
  newest: string
  // Where the reading of the older ones goes on; null for its start.
  after: string | null
  // Whether every older one has been read.
  isWhole: boolean
}
// By "owner/repo".
export type Histories = Record<string, PullHistory>

// How many pages of older ones one refresh reads at most, so that a very
// long history cannot hold up the board. The next refresh goes on from there.
const PAGES_PER_REFRESH = 5

const keyOf = (owner: string, repo: string): string => `${owner}/${repo}`

const union = (held: MergedPull[], more: MergedPull[]): MergedPull[] => [
  ...new Map([...held, ...more].map(one => [one.number, one])).values(),
]

const pullOf = (pr: Pr): MergedPull => ({
  number: pr.number,
  title: pr.title,
  headRefName: pr.headRefName,
  mergedAt: pr.mergedAt ?? '',
  createdAt: pr.createdAt,
})

const mergedIn = (prs: Pr[]): MergedPull[] => prs.filter(one => one.state === 'MERGED').map(pullOf)

// Adds the page of the minute's query. With a gap between it and the last
// one (more merges than a page while the app was closed), the older ones are
// read once more from the start; what is known stays.
const withPage = (held: PullHistory | undefined, page: MergedPage, prs: Pr[]): PullHistory => {
  const pulls = union(held?.pulls ?? [], mergedIn(prs))
  // The same newest change means that nothing changed since, also where a
  // whole page changed in one second.
  const isJoined =
    held !== undefined &&
    held.newest !== '' &&
    page.oldest !== '' &&
    (page.oldest < held.newest || page.newest === held.newest)

  return isJoined
    ? { ...held, pulls, newest: page.newest }
    : { pulls, newest: page.newest, after: null, isWhole: false }
}

// Oldest first by creation: in that order nothing moves while it is read, so
// the reading can go on at its cursor in a later refresh.
const olderList = (after: string | null): string =>
  `mergedPulls: pullRequests(first: 100, states: MERGED, orderBy: {field: CREATED_AT, direction: ASC}${
    after === null ? '' : `, after: ${JSON.stringify(after)}`
  }) { pageInfo { hasNextPage endCursor } nodes { ${MERGED_FIELDS} } }`

// Completes what `fetchAll` read: `repos` with every merged pull request, and
// `held` as it is to be stored. `last` is what the board showed before. While
// older ones are missing, the merged ones from there stay, and `older` says
// why they are missing.
export const readOlder = async (
  run: Run,
  owner: Plan['owner'],
  fresh: Record<string, FreshRepo>,
  held: Histories,
  last: Record<string, RepoData>,
): Promise<{ repos: Record<string, RepoData>; held: Histories }> => {
  const next: Histories = {}
  for (const [repo, data] of Object.entries(fresh)) {
    const key = keyOf(owner, repo)
    const known = held[key]
    if (data.error) {
      if (known !== undefined) next[key] = known
    } else if (data.page !== undefined) {
      next[key] = withPage(known, data.page, data.prs)
    }
  }

  const failed = new Set<string>()
  for (let round = 0; round < PAGES_PER_REFRESH; round += 1) {
    const open = Object.keys(fresh).filter(repo => {
      const one = next[keyOf(owner, repo)]

      return one !== undefined && !one.isWhole && !failed.has(repo) && fresh[repo]?.error === false
    })
    if (open.length === 0) break

    const pages = await readPages(
      run,
      owner,
      open.map(repo => {
        const after = next[keyOf(owner, repo)]?.after ?? null

        return { repo, name: 'mergedPulls', list: olderList(after), after }
      }),
    )
    for (const [index, repo] of open.entries()) {
      const key = keyOf(owner, repo)
      const page = pages[index] ?? null
      const one = next[key]
      if (page === null || one === undefined) {
        failed.add(repo)
      } else {
        next[key] = {
          ...one,
          pulls: union(one.pulls, mergedIn(page.nodes.map(mergedOf))),
          after: page.next,
          isWhole: page.next === null,
        }
      }
    }
  }

  const repos = Object.fromEntries(
    Object.entries(fresh).map(([repo, { page: _, ...data }]): [string, RepoData] => {
      const one = next[keyOf(owner, repo)]
      if (data.error || one === undefined) return [repo, data]

      const pulls = one.isWhole ? one.pulls : union(mergedIn(last[repo]?.prs ?? []), one.pulls)
      const numbers = new Set(pulls.map(pull => pull.number))
      // An open one can have been merged since the first call.
      const open = data.prs.filter(pr => pr.state !== 'MERGED' && !numbers.has(pr.number))
      const prs = [...open, ...pulls.map(mergedOf).sort(newestFirst)]

      return [
        repo,
        { ...data, prs, ...(one.isWhole ? {} : { older: failed.has(repo) ? ('failed' as const) : ('reading' as const) }) },
      ]
    }),
  )

  return { repos, held: next }
}

const isPull = (value: unknown): value is MergedPull =>
  isObject(value) &&
  typeof value.number === 'number' &&
  Number.isInteger(value.number) &&
  value.number > 0 &&
  [value.title, value.headRefName, value.mergedAt, value.createdAt].every(one => typeof one === 'string')

// What the store holds, checked: a damaged repository is dropped, and one
// with a damaged entry is read again. So is one whose reading had not ended:
// it starts over, and what it found is kept.
export const restoreHistories = (stored: unknown): Histories => {
  if (!isObject(stored)) return {}

  return Object.fromEntries(
    Object.entries(stored).flatMap(([key, one]): [string, PullHistory][] => {
      if (!isObject(one) || !Array.isArray(one.pulls) || typeof one.newest !== 'string') return []

      const pulls = one.pulls.filter(isPull)

      return [
        [
          key,
          {
            pulls,
            newest: one.newest,
            after: null,
            isWhole: one.isWhole === true && pulls.length === one.pulls.length,
          },
        ],
      ]
    }),
  )
}
