import { expect, test } from 'claude-code/testing'

import {
  buildQuery,
  failedRepos,
  fetchAll,
  lookArgv,
  mergeArgv,
  parseChangelog,
  parseLook,
  parseRepos,
  parseStart,
  parseTouchesWorkflows,
  publishArgv,
  startArgv,
  worktreeBranches,
} from './github'
import type { Run } from './github'
import type { Plan } from './plan'

const PLAN: Plan = {
  owner: 'o',
  clones: 'C:/clones',
  projects: [
    { repo: 'a', steps: [] },
    { repo: 'b', steps: [] },
  ],
}

const block = (part: Record<string, unknown> = {}) => ({
  visibility: 'PRIVATE',
  viewerDefaultMergeMethod: 'SQUASH',
  mergedPulls: { pageInfo: { hasNextPage: false }, nodes: [] },
  openPulls: {
    pageInfo: { hasNextPage: false },
    nodes: [
      {
        number: 3,
        title: 'Phase 2',
        state: 'OPEN',
        headRefName: 'phase/2-x',
        mergedAt: null,
        createdAt: '2026-11-12T07:00:00Z',
        isDraft: false,
        mergeable: 'MERGEABLE',
        headRefOid: 'abc123',
        isCrossRepository: false,
        author: { login: 'alex' },
        commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
      },
    ],
  },
  refs: { nodes: [{ name: 'main' }, { name: 'phase/2-x' }] },
  releases: {
    nodes: [
      { tagName: 'v2-draft', publishedAt: null, isDraft: true, isLatest: false },
      { tagName: 'v1.0.0', publishedAt: '2026-11-01T00:00:00Z', isDraft: false, isLatest: true },
    ],
  },
  ...part,
})

test('the query asks for every repo in one call, under one alias each', () => {
  const query = buildQuery('o', ['a', 'b'])

  expect(query.includes('r0: repository(owner: "o", name: "a")')).toBe(true)
  expect(query.includes('r1: repository(owner: "o", name: "b")')).toBe(true)
  expect(query.includes('first: 100')).toBe(true)
})

test('an answer becomes pull requests, branches without main, and published releases', () => {
  const parsed = parseRepos({ data: { r0: block() } }, ['a'])

  expect(parsed.a).toEqual({
    error: false,
    prs: [
      {
        number: 3,
        title: 'Phase 2',
        state: 'OPEN',
        headRefName: 'phase/2-x',
        mergedAt: null,
        createdAt: '2026-11-12T07:00:00Z',
        isDraft: false,
        checks: 'SUCCESS',
        mergeable: true,
        headOid: 'abc123',
        isCrossRepository: false,
        author: 'alex',
      },
    ],
    branches: ['phase/2-x'],
    worktrees: [],
    releases: [{ tagName: 'v1.0.0', publishedAt: '2026-11-01T00:00:00Z', isLatest: true }],
    // A draft is no release yet: it is kept apart, for the Publish button.
    // Without a tag yet, so it is marked: its commit is the draft's target.
    drafts: [{ tagName: 'v2-draft', checks: null, hasTag: false }],
    visibility: 'PRIVATE',
    mergeMethod: 'SQUASH',
  })
})

test('a drafted release carries the state of the checks of its tag\'s commit', () => {
  const draft = (tagName: string, state: unknown) => ({
    tagName,
    publishedAt: null,
    isDraft: true,
    isLatest: false,
    tagCommit: state === undefined ? null : { statusCheckRollup: state === null ? null : { state } },
  })
  const parsed = parseRepos(
    {
      data: {
        r0: block({
          releases: {
            nodes: [
              draft('v1.3.0', 'SUCCESS'),
              draft('v1.2.1', 'FAILURE'),
              draft('v1.2.0', 'PENDING'),
              // A state the dashboard does not know, no checks at all, no tag yet.
              draft('v1.1.2', 'SOMETHING_NEW'),
              draft('v1.1.1', null),
              draft('v1.1.0', undefined),
              draft('', 'SUCCESS'),
            ],
          },
        }),
      },
    },
    ['a'],
  )

  expect(parsed.a?.drafts).toEqual([
    { tagName: 'v1.3.0', checks: 'SUCCESS' },
    { tagName: 'v1.2.1', checks: 'FAILURE' },
    { tagName: 'v1.2.0', checks: 'PENDING' },
    { tagName: 'v1.1.2', checks: null },
    { tagName: 'v1.1.1', checks: null },
    { tagName: 'v1.1.0', checks: null, hasTag: false },
  ])
  expect(parsed.a?.releases).toEqual([])
  expect(buildQuery('o', ['a']).includes('tagCommit { oid statusCheckRollup { state } ')).toBe(true)
})

test("a drafted release carries its tag's commit, where GitHub names one", () => {
  const draft = (tagName: string, oid: unknown) => ({
    tagName,
    publishedAt: null,
    isDraft: true,
    isLatest: false,
    tagCommit: { oid, statusCheckRollup: { state: 'FAILURE' } },
  })
  const parsed = parseRepos(
    {
      data: {
        r0: block({
          releases: { nodes: [draft('v2.0.0', 'abc123def'), draft('v1.9.0', ''), draft('v1.8.0', 7)] },
        }),
      },
    },
    ['a'],
  )

  expect(parsed.a?.drafts).toEqual([
    { tagName: 'v2.0.0', checks: 'FAILURE', oid: 'abc123def' },
    // No commit that can be asked about: the field is left out.
    { tagName: 'v1.9.0', checks: 'FAILURE' },
    { tagName: 'v1.8.0', checks: 'FAILURE' },
  ])
})

test('the query asks how the user merges and whether each pull request can be merged', () => {
  const query = buildQuery('o', ['a'])

  expect(query.includes('viewerDefaultMergeMethod')).toBe(true)
  expect(query.includes('mergeable')).toBe(true)
})

test('conflicts, an unknown state and a missing merge method are read plainly', () => {
  const withPr = (mergeable: unknown, method?: unknown) => ({
    data: {
      r0: block({
        viewerDefaultMergeMethod: method,
        openPulls: {
          pageInfo: { hasNextPage: false },
          nodes: [{ number: 3, state: 'OPEN', headRefName: 'phase/2-x', mergeable }],
        },
      }),
    },
  })

  expect(parseRepos(withPr('CONFLICTING'), ['a']).a?.prs[0]?.mergeable).toBe(false)
  expect(parseRepos(withPr('UNKNOWN'), ['a']).a?.prs[0]?.mergeable).toBe(null)
  expect(parseRepos(withPr(undefined), ['a']).a?.prs[0]?.mergeable).toBe(null)
  expect(parseRepos(withPr('MERGEABLE', 'REBASE'), ['a']).a?.mergeMethod).toBe('REBASE')
  expect(parseRepos(withPr('MERGEABLE', 'weird'), ['a']).a?.mergeMethod).toBe('MERGE')
  expect(parseRepos(withPr('MERGEABLE'), ['a']).a?.mergeMethod).toBe('MERGE')
})

test('a merge is one gh call for one pull request, with the method as its flag', () => {
  // Pinned to the commit the dashboard saw: if the branch moved since, gh refuses.
  expect(mergeArgv('o', 'a', 7, 'SQUASH', 'abc123')).toEqual([
    'gh', 'pr', 'merge', '7', '--repo', 'o/a', '--squash', '--match-head-commit', 'abc123',
  ])
  expect(mergeArgv('o', 'a', 7, 'MERGE', 'abc123')[6]).toBe('--merge')
  expect(mergeArgv('o', 'a', 7, 'REBASE', 'abc123')[6]).toBe('--rebase')
})

test('a publish is one gh call that takes one drafted release out of draft', () => {
  // The tag must exist already: without it GitHub would make one on the
  // default branch. gh checks that only for a tag given with --tag, so it is
  // there twice. As the name it stands after "--", so none is read as an option.
  expect(publishArgv('o', 'a', 'v1.2.0')).toEqual([
    'gh', 'release', 'edit', '--repo', 'o/a', '--draft=false', '--tag=v1.2.0', '--verify-tag', '--', 'v1.2.0',
  ])
  expect(publishArgv('o', 'a', '--notes=x').slice(-4)).toEqual([
    '--tag=--notes=x', '--verify-tag', '--', '--notes=x',
  ])
})

test('a draft without a tag is published at the commit it was checked at, and gets that tag there', () => {
  // No --verify-tag: the tag does not exist yet. --target pins where GitHub
  // makes it, so a newer head of the default branch is never tagged.
  expect(publishArgv('o', 'a', 'v1.2.0', TARGET)).toEqual([
    'gh', 'release', 'edit', '--repo', 'o/a', '--draft=false', '--tag=v1.2.0', `--target=${TARGET}`, '--', 'v1.2.0',
  ])
  // A draft with a tag builds the same command as before.
  expect(publishArgv('o', 'a', 'v1.2.0', undefined)).toEqual(publishArgv('o', 'a', 'v1.2.0'))
  expect(publishArgv('o', 'a', 'v1.2.0')).toContain('--verify-tag')
})

test('a draft that could not be published by its tag is not kept', () => {
  const node = (tagName: string, isDraft: boolean) => ({
    tagName,
    publishedAt: isDraft ? null : '2026-11-01T10:00:00Z',
    isDraft,
    isLatest: false,
    tagCommit: { statusCheckRollup: { state: 'SUCCESS' } },
  })
  const parsed = parseRepos(
    {
      data: {
        r0: {
          visibility: 'PRIVATE',
          mergedPulls: { nodes: [] },
          openPulls: { nodes: [] },
          refs: { nodes: [] },
          releases: {
            nodes: [
              node('v1.3.0', true),
              // A release under this tag is out already: gh would find that one.
              node('v1.2.0', true),
              node('v1.2.0', false),
              node('v'.repeat(201), true),
              node('v'.repeat(200), true),
            ],
          },
        },
      },
    },
    ['a'],
  )

  expect(parsed.a?.drafts?.map(draft => draft.tagName)).toEqual(['v1.3.0', 'v'.repeat(200)])
  expect(parsed.a?.releases.map(release => release.tagName)).toEqual(['v1.2.0'])
})

test('the query asks for the head commit, the author and whether a pull request is from a fork', () => {
  const query = buildQuery('o', ['a'])

  expect(query.includes('headRefOid')).toBe(true)
  expect(query.includes('isCrossRepository')).toBe(true)
  expect(query.includes('author { login }')).toBe(true)
})

test('a pull request from a fork, or without an author, is read as such', () => {
  const answer = {
    data: {
      r0: block({
        openPulls: {
          pageInfo: { hasNextPage: false },
          nodes: [{ number: 3, state: 'OPEN', headRefName: 'x', isCrossRepository: true, author: null }],
        },
      }),
    },
  }
  const parsed = parseRepos(answer, ['a']).a?.prs[0]

  expect(parsed?.isCrossRepository).toBe(true)
  expect(parsed?.author).toBe('unknown')
  expect(parsed?.headOid).toBe('')
})

test('a pull request without commits or checks has no checks', () => {
  const withCommits = (commits: unknown) => ({
    data: {
      r0: block({
        openPulls: {
          pageInfo: { hasNextPage: false },
          nodes: [{ number: 3, state: 'OPEN', headRefName: 'phase/2-x', commits }],
        },
      }),
    },
  })
  const noCommits = withCommits({ nodes: [] })
  const noRollup = withCommits({ nodes: [{ commit: { statusCheckRollup: null } }] })

  expect(parseRepos(noCommits, ['a']).a?.prs[0]?.checks).toBe(null)
  expect(parseRepos(noRollup, ['a']).a?.prs[0]?.checks).toBe(null)
})

// A check suite of GitHub Actions (one workflow run), or of another app.
const suite = (status: unknown, slug = 'github-actions') => ({ status, app: { slug } })

test('checks count as finished only when every GitHub Actions suite of the commit has completed', () => {
  const checksOf = (state: string | null, suites: unknown) =>
    parseRepos(
      {
        data: {
          r0: block({
            openPulls: {
              pageInfo: { hasNextPage: false },
              nodes: [
                {
                  number: 3,
                  state: 'OPEN',
                  headRefName: 'phase/2-x',
                  commits: {
                    nodes: [
                      {
                        commit: {
                          statusCheckRollup: state === null ? null : { state },
                          ...(suites === undefined ? {} : { checkSuites: { nodes: suites } }),
                        },
                      },
                    ],
                  },
                },
              ],
            },
          }),
        },
      },
      ['a'],
    ).a?.prs[0]?.checks

  // Every job that exists passed, but the run is not over: a job that waits
  // for others is not even listed until they end.
  expect(checksOf('SUCCESS', [suite('COMPLETED'), suite('IN_PROGRESS')])).toBe('PENDING')
  expect(checksOf('SUCCESS', [suite('QUEUED')])).toBe('PENDING')
  expect(checksOf('SUCCESS', [suite('WAITING')])).toBe('PENDING')
  // A failed job while others still run is not the end either.
  expect(checksOf('FAILURE', [suite('IN_PROGRESS')])).toBe('PENDING')
  // A run that has listed no job yet is on its way, not "none ran".
  expect(checksOf(null, [suite('QUEUED')])).toBe('PENDING')
  // A suite of a shape the dashboard does not know is not taken as ended.
  expect(checksOf('SUCCESS', [suite(undefined)])).toBe('PENDING')
  // Every run ended.
  expect(checksOf('SUCCESS', [suite('COMPLETED'), suite('COMPLETED')])).toBe('SUCCESS')
  expect(checksOf('FAILURE', [suite('COMPLETED'), suite('COMPLETED')])).toBe('FAILURE')
  // Another app's suite can stay queued for ever and counts for nothing.
  expect(checksOf('SUCCESS', [suite('QUEUED', 'other-app'), suite('COMPLETED')])).toBe('SUCCESS')
  // No suites, or none listed: the rollup alone, as before.
  expect(checksOf('SUCCESS', [])).toBe('SUCCESS')
  expect(checksOf('SUCCESS', undefined)).toBe('SUCCESS')
  expect(checksOf(null, undefined)).toBe(null)
  expect(checksOf('SUCCESS', [7, null])).toBe('SUCCESS')
})

test('the query asks for the check suites wherever it asks for the checks of a commit', () => {
  const query = buildQuery('o', ['a'])
  const suites = 'checkSuites(first: 20) { nodes { status app { slug } } }'

  expect(query.includes(`commit { statusCheckRollup { state } ${suites} }`)).toBe(true)
  expect(query.includes(`tagCommit { oid statusCheckRollup { state } ${suites} }`)).toBe(true)
})

test('a drafted release whose run has not ended does not read as passed', () => {
  const parsed = parseRepos(
    {
      data: {
        r0: block({
          releases: {
            nodes: [
              {
                tagName: 'v1.3.0',
                publishedAt: null,
                isDraft: true,
                isLatest: false,
                tagCommit: {
                  statusCheckRollup: { state: 'SUCCESS' },
                  checkSuites: { nodes: [suite('COMPLETED'), suite('IN_PROGRESS')] },
                },
              },
            ],
          },
        }),
      },
    },
    ['a'],
  )

  expect(parsed.a?.drafts).toEqual([{ tagName: 'v1.3.0', checks: 'PENDING' }])
})

test('a list GitHub left out makes the read of that repo a failed one, not an empty list', () => {
  for (const list of ['mergedPulls', 'openPulls', 'refs']) {
    for (const value of [null, undefined, {}, { nodes: null }]) {
      expect(parseRepos({ data: { r0: block({ [list]: value }) } }, ['a']).a?.error).toBe(true)
    }
  }
})

test('a repo GitHub did not return is marked failed, the others are kept', () => {
  const parsed = parseRepos({ data: { r0: null, r1: block() } }, ['a', 'b'])

  expect(parsed.a?.error).toBe(true)
  expect(parsed.b?.error).toBe(false)
})

test('an answer of any wrong shape marks every repo failed and never throws', () => {
  for (const answer of ['garbage', null, undefined, {}, { data: 7 }, { data: { r0: 'x' } }]) {
    expect(parseRepos(answer, ['a']).a?.error).toBe(true)
  }
  expect(failedRepos(['a']).a).toEqual({
    error: true,
    prs: [],
    branches: [],
    worktrees: [],
    releases: [],
    visibility: 'UNKNOWN',
    mergeMethod: 'MERGE',
  })
})

test('fetching runs gh exactly once and reads its answer, while every draft has its tag', async () => {
  const calls: (readonly string[])[] = []
  const tagged = block({
    releases: {
      nodes: [{ tagName: 'v2', publishedAt: null, isDraft: true, isLatest: false, tagCommit: { oid: 'abc' } }],
    },
  })
  const run: Run = async argv => {
    calls.push(argv)

    return { exitCode: 0, stdout: JSON.stringify({ data: { r0: tagged, r1: tagged } }) }
  }

  const repos = await fetchAll(run, PLAN)

  expect(calls.length).toBe(1)
  expect(calls[0]?.slice(0, 4)).toEqual(['gh', 'api', 'graphql', '-f'])
  expect(repos.a?.error).toBe(false)
  expect(repos.b?.prs.length).toBe(1)
})

test('one repo GitHub cannot find fails alone; gh exits 1 but the others are kept', async () => {
  // Seen live: gh exits 1 and still prints `data`, with the missing repo null.
  const partial: Run = async () => ({
    exitCode: 1,
    stdout: JSON.stringify({
      data: { r0: block(), r1: null },
      errors: [{ message: 'Could not resolve to a Repository' }],
    }),
  })

  const repos = await fetchAll(partial, PLAN)

  expect(repos.a?.error).toBe(false)
  expect(repos.a?.prs.length).toBe(1)
  expect(repos.b?.error).toBe(true)
})

test('gh failing, throwing or printing nonsense marks every repo failed', async () => {
  const failing: Run = async () => ({ exitCode: 1, stdout: '' })
  const throwing: Run = async () => {
    throw new Error('gh not found')
  }
  const nonsense: Run = async () => ({ exitCode: 0, stdout: '<html>' })

  for (const run of [failing, throwing, nonsense]) {
    const repos = await fetchAll(run, PLAN)
    expect(repos.a?.error).toBe(true)
    expect(repos.b?.error).toBe(true)
  }
})

// The release flow that makes the tag only on publish: GitHub names no
// commit for the draft's tag, only the draft's target, and that only by REST.
const TARGET = '0123456789abcdef0123456789abcdef01234567'
const ONE: Plan = { ...PLAN, projects: [{ repo: 'a', steps: [] }] }
const tagless = () =>
  block({
    releases: {
      nodes: [
        { tagName: 'v1.2.0', publishedAt: null, isDraft: true, isLatest: false, tagCommit: null },
        { tagName: 'v1.1.0', publishedAt: '2026-11-01T00:00:00Z', isDraft: false, isLatest: true, tagCommit: { oid: 'old' } },
      ],
    },
  })
const restDraft = (target: string, tag = 'v1.2.0') => ({ tag_name: tag, draft: true, target_commitish: target })
const rollup = (oid: string, state: unknown) => ({ data: { t0: { object: { oid, statusCheckRollup: { state } } } } })
// Answers each of the three questions with its own text, and keeps what was asked.
const routed = (releases: unknown, target: unknown, calls: (readonly string[])[] = []): Run => async argv => {
  calls.push(argv)
  const last = argv.at(-1) ?? ''
  const answer = last.startsWith('repos/') ? releases : last.includes('t0: ') ? target : { data: { r0: tagless() } }

  return { exitCode: 0, stdout: typeof answer === 'string' ? answer : JSON.stringify(answer) }
}

test('a draft without a tag carries the checks of the full commit it targets', async () => {
  const calls: (readonly string[])[] = []
  const repos = await fetchAll(routed([restDraft(TARGET)], rollup(TARGET, 'SUCCESS'), calls), ONE)

  expect(repos.a?.drafts).toEqual([{ tagName: 'v1.2.0', checks: 'SUCCESS', oid: TARGET, hasTag: false }])
  // One read-only REST call for the repo, one GraphQL call for the commits.
  expect(calls.length).toBe(3)
  expect(calls[1]).toEqual(['gh', 'api', 'repos/o/a/releases?per_page=20'])
  expect(calls[2]?.slice(0, 4)).toEqual(['gh', 'api', 'graphql', '-f'])
  expect(calls[2]?.at(-1)).toContain(`object(oid: "${TARGET}")`)
  // Failed checks there are read as for any other commit.
  const failed = await fetchAll(routed([restDraft(TARGET)], rollup(TARGET, 'FAILURE')), ONE)
  expect(failed.a?.drafts).toEqual([{ tagName: 'v1.2.0', checks: 'FAILURE', oid: TARGET, hasTag: false }])
  // And so are its check suites: a run that has not ended is not passed.
  expect(calls[2]?.at(-1)).toContain('checkSuites(first: 20) { nodes { status app { slug } } }')
  const running = {
    data: {
      t0: {
        object: {
          oid: TARGET,
          statusCheckRollup: { state: 'SUCCESS' },
          checkSuites: { nodes: [suite('IN_PROGRESS')] },
        },
      },
    },
  }
  const unfinished = await fetchAll(routed([restDraft(TARGET)], running), ONE)
  expect(unfinished.a?.drafts).toEqual([{ tagName: 'v1.2.0', checks: 'PENDING', oid: TARGET, hasTag: false }])
})

test('a draft without a tag that targets a branch or a short id gets no checks', async () => {
  // GitHub would tag whatever the branch points at by the time of the click.
  for (const target of ['main', TARGET.slice(0, 7), TARGET.toUpperCase(), `${TARGET}0`, '']) {
    const calls: (readonly string[])[] = []
    const repos = await fetchAll(routed([restDraft(target)], rollup(target, 'SUCCESS'), calls), ONE)

    expect(repos.a?.drafts).toEqual([{ tagName: 'v1.2.0', checks: null, hasTag: false }])
    expect(calls.length).toBe(2)
  }
})

test('a draft without a tag keeps no checks when the target cannot be read for certain', async () => {
  const none = [{ tagName: 'v1.2.0', checks: null, hasTag: false }]
  const answers: [unknown, unknown][] = [
    // REST answers nonsense, names no draft by that tag, or two drafts that disagree.
    ['<html>', rollup(TARGET, 'SUCCESS')],
    [{ message: 'Not Found' }, rollup(TARGET, 'SUCCESS')],
    [[restDraft(TARGET, 'v9.9.9'), { ...restDraft(TARGET), draft: false }], rollup(TARGET, 'SUCCESS')],
    [[restDraft(TARGET), restDraft('f'.repeat(40))], rollup(TARGET, 'SUCCESS')],
    // GraphQL answers nonsense, about another commit, or with no commit.
    [[restDraft(TARGET)], '<html>'],
    [[restDraft(TARGET)], rollup('f'.repeat(40), 'SUCCESS')],
    [[restDraft(TARGET)], { data: { t0: { object: null } } }],
  ]
  for (const [releases, target] of answers) {
    const repos = await fetchAll(routed(releases, target), ONE)
    expect(repos.a?.error).toBe(false)
    expect(repos.a?.prs.length).toBe(1)
    expect(repos.a?.drafts).toEqual(none)
  }

  const throwing: Run = async argv => {
    if (argv.at(-1)?.startsWith('repos/') === true) throw new Error('gh not found')

    return { exitCode: 0, stdout: JSON.stringify({ data: { r0: tagless() } }) }
  }
  expect((await fetchAll(throwing, ONE)).a?.drafts).toEqual(none)
})

test('local branches come from git worktrees, without main', async () => {
  const run: Run = async argv => {
    expect(argv).toEqual(['git', '-C', 'C:/clones/a', 'worktree', 'list', '--porcelain'])

    return {
      exitCode: 0,
      stdout: [
        'worktree C:/clones/a',
        'HEAD abc',
        'branch refs/heads/main',
        '',
        'worktree C:/clones/a/.claude/worktrees/x',
        'HEAD def',
        'branch refs/heads/phase/9-x',
        '',
      ].join('\n'),
    }
  }

  expect(await worktreeBranches(run, 'C:/clones/a')).toEqual(['phase/9-x'])
})

test('a missing clone or a git failure yields no local branches', async () => {
  const failing: Run = async () => ({ exitCode: 128, stdout: '' })
  const throwing: Run = async () => {
    throw new Error('no git')
  }

  expect(await worktreeBranches(failing, 'C:/nope')).toEqual([])
  expect(await worktreeBranches(throwing, 'C:/nope')).toEqual([])
})

test('the lookup asks once for the text, files and line counts of one pull request', () => {
  expect(lookArgv('o', 'a', 7)).toEqual([
    'gh', 'pr', 'view', '7', '--repo', 'o/a', '--json', 'body,files,additions,deletions,changedFiles',
  ])
})

test("the look counts the files GitHub counts, and cuts a file's path at 300 characters", () => {
  // The list of files stops at 100; `changedFiles` is the true number.
  const look = parseLook(
    JSON.stringify({ changedFiles: 250, files: [{ path: 'p'.repeat(900), additions: 1, deletions: 0 }] }),
  )

  expect(look?.fileCount).toBe(250)
  expect(look?.files[0]?.path.length).toBe(300)
  // A count smaller than the list cannot be right; the list wins.
  expect(parseLook('{"changedFiles":0,"files":[{"path":"a"},{"path":"b"}]}')?.fileCount).toBe(2)
})

test('the look into a pull request holds its text, its files and its line counts', () => {
  const answer = JSON.stringify({
    body: 'Adds the checks.\r\n\r\nTested on both systems.  ',
    additions: 40,
    deletions: 7,
    files: [
      { path: 'src/a.py', additions: 30, deletions: 7 },
      { path: 'CHANGELOG.md', additions: 10, deletions: 0 },
    ],
  })

  expect(parseLook(answer)).toEqual({
    body: 'Adds the checks.\n\nTested on both systems.',
    additions: 40,
    deletions: 7,
    fileCount: 2,
    files: [
      { path: 'src/a.py', additions: 30, deletions: 7 },
      { path: 'CHANGELOG.md', additions: 10, deletions: 0 },
    ],
  })
})

test('a long pull request is cut: 12,000 characters of text and 40 files, with the true count kept', () => {
  const many = Array.from({ length: 55 }, (_, index) => ({ path: `f${index}`, additions: 1, deletions: 0 }))
  const look = parseLook(JSON.stringify({ body: 'x'.repeat(20_000), additions: 55, deletions: 0, files: many }))

  // The window shows the text in full; only a runaway one is cut.
  expect(look?.body.length).toBe(12_000)
  expect(look?.files.length).toBe(40)
  expect(look?.fileCount).toBe(55)
})

test('a look that cannot be read is none, and missing parts count as empty', () => {
  expect(parseLook('not json')).toBeNull()
  expect(parseLook('{"files":7}')).toBeNull()
  // A file without a path is left out; counts that are not numbers are 0.
  expect(parseLook('{"files":[{"additions":"x"},{"path":"a"}]}')).toEqual({
    body: '',
    additions: 0,
    deletions: 0,
    fileCount: 1,
    files: [{ path: 'a', additions: 0, deletions: 0 }],
  })
})

test('a pull request has a changelog entry when it changes CHANGELOG.md at the top of the repo', () => {
  const files = (...paths: string[]) => JSON.stringify({ files: paths.map(path => ({ path })) })

  expect(parseChangelog(files('src/a.py', 'CHANGELOG.md'))).toBe(true)
  expect(parseChangelog(files('src/a.py', 'docs/CHANGELOG.md'))).toBe(false)
  expect(parseChangelog(files())).toBe(false)
  // An answer that cannot be read is no answer: the part stays "not looked up".
  expect(parseChangelog('not json')).toBeNull()
  expect(parseChangelog('{"files":7}')).toBeNull()
  expect(parseChangelog('{}')).toBeNull()
})

// One answer to the question "did the checks of this commit start?".
const startAnswer = (nodes: unknown[], hasMore = false) =>
  JSON.stringify({
    data: {
      repository: {
        object: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: hasMore }, nodes } } },
      },
    },
  })
// What GitHub writes on a job it did not start while an account is blocked.
const BLOCKED =
  "The job was not started because recent account payments have failed or your spending limit needs to be increased. Please check the 'Billing & plans' section in your settings"
// A job of GitHub Actions that has ended. One that failed without a step
// carries GitHub's words unless the test says otherwise.
const job = (conclusion: string | null, steps: number, part: Record<string, unknown> = {}) => ({
  __typename: 'CheckRun',
  status: 'COMPLETED',
  conclusion,
  steps: { totalCount: steps },
  checkSuite: { app: { slug: 'github-actions' } },
  annotations: {
    nodes: steps === 0 && conclusion !== null && !['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(conclusion) ? [{ message: BLOCKED }] : [],
  },
  ...part,
})

test('the start lookup is one gh call whose owner, repo and commit travel as variables', () => {
  const argv = startArgv('o', 'a', 'abc123')

  expect(argv.slice(0, 4)).toEqual(['gh', 'api', 'graphql', '-f'])
  expect(argv.slice(5)).toEqual(['-f', 'owner=o', '-f', 'name=a', '-f', 'oid=abc123'])
  // The query itself names none of them, and asks for what the answer needs.
  expect(argv[4]?.startsWith('query=query($owner: String!, $name: String!, $oid: GitObjectID!)')).toBe(true)
  expect(argv[4]).toContain('steps(first: 1) { totalCount }')
  expect(argv[4]).toContain(
    'checkSuite { id conclusion app { slug } workflowRun { event runNumber workflow { id } } }',
  )
  expect(argv[4]).toContain('annotations(first: 5) { nodes { message } }')
  expect(argv[4]).toContain('status conclusion')
  expect(argv[4]).not.toContain('abc123')
})

test('checks did not start when no job ran a step and GitHub says of every failed one that it did not start it', () => {
  expect(parseStart(startAnswer([job('FAILURE', 0), job('FAILURE', 0)]))).toBe(false)
  expect(parseStart(startAnswer([job('TIMED_OUT', 0), job('CANCELLED', 0), job('STARTUP_FAILURE', 0)]))).toBe(false)
  // Skipped jobs and neutral checks of another app have no steps either;
  // they did not fail, so they say nothing.
  expect(
    parseStart(
      startAnswer([
        job('FAILURE', 0),
        job('SKIPPED', 0),
        job('NEUTRAL', 0, { checkSuite: { app: { slug: 'github-advanced-security' } } }),
      ]),
    ),
  ).toBe(false)
})

test('a job without a step that GitHub does not call "not started" failed for a reason of its own', () => {
  // A mistake in the workflow file ends a job without a step too.
  expect(parseStart(startAnswer([job('FAILURE', 0, { annotations: { nodes: [] } })]))).toBe(true)
  expect(
    parseStart(startAnswer([job('STARTUP_FAILURE', 0, { annotations: { nodes: [{ message: 'Invalid workflow file' }] } })])),
  ).toBe(true)
  expect(parseStart(startAnswer([job('FAILURE', 0, { annotations: undefined })]))).toBe(true)
  // One of two carries the words, the other does not.
  expect(parseStart(startAnswer([job('FAILURE', 0), job('FAILURE', 0, { annotations: { nodes: [] } })]))).toBe(true)
})

test('checks started when any job ran a step, a failed one is not a job of GitHub Actions, or a status failed', () => {
  expect(parseStart(startAnswer([job('FAILURE', 0), job('FAILURE', 3)]))).toBe(true)
  // A job that passed with steps beside one that never started: GitHub does
  // start jobs here, so the failure is one to look at.
  expect(parseStart(startAnswer([job('FAILURE', 0), job('SUCCESS', 5)]))).toBe(true)
  expect(parseStart(startAnswer([job('FAILURE', 0, { checkSuite: { app: { slug: 'another-app' } } })]))).toBe(true)
  expect(parseStart(startAnswer([job('FAILURE', 0), { __typename: 'StatusContext', state: 'FAILURE' }]))).toBe(true)
  expect(parseStart(startAnswer([{ __typename: 'StatusContext', state: 'ERROR' }]))).toBe(true)
  // A job whose step count or app is not given is not known to be unstarted.
  expect(parseStart(startAnswer([{ __typename: 'CheckRun', conclusion: 'FAILURE' }]))).toBe(true)
})

test('while a job is queued or running, whether the checks started is not known yet', () => {
  expect(parseStart(startAnswer([job('FAILURE', 0), job(null, 0, { status: 'QUEUED' })]))).toBeNull()
  expect(parseStart(startAnswer([job('FAILURE', 0), job(null, 0, { status: 'IN_PROGRESS' })]))).toBeNull()
  // One that runs with steps already shows that GitHub starts jobs here.
  expect(parseStart(startAnswer([job('FAILURE', 0), job(null, 3, { status: 'IN_PROGRESS' })]))).toBe(true)
})

test('in doubt the checks count as started, so a doubt never hides a real failure', () => {
  // Nothing failed that the answer shows, or it shows only a part.
  expect(parseStart(startAnswer([job('SUCCESS', 5)]))).toBe(true)
  expect(parseStart(startAnswer([job('SUCCESS', 0)]))).toBe(true)
  expect(parseStart(startAnswer([]))).toBe(true)
  expect(parseStart(startAnswer([job('FAILURE', 0)], true))).toBe(true)
})

// A job of one run of a workflow: 39 was replaced by 40 unless the test says otherwise.
const REPLACED = { nodes: [{ message: 'Canceling since a higher priority waiting request for ci-16 exists' }] }
const NO_WORDS = { nodes: [] }
const runSuite = (runNumber: number, part: Record<string, unknown> = {}, run: Record<string, unknown> = {}) => ({
  checkSuite: {
    id: `suite-${runNumber}`,
    conclusion: runNumber === 39 ? 'CANCELLED' : 'FAILURE',
    app: { slug: 'github-actions' },
    workflowRun: { event: 'pull_request', runNumber, workflow: { id: 'ci' }, ...run },
    ...part,
  },
})
// What GitHub answered for a commit whose first run an edit of the pull
// request replaced, while it started no job of either run.
const replacedRun = (old = runSuite(39), newer = runSuite(40)) => [
  job('FAILURE', 0, newer),
  job('CANCELLED', 0, { ...old, annotations: REPLACED }),
  job('CANCELLED', 0, { ...old, annotations: NO_WORDS }),
  job('SKIPPED', 0, old),
  job('FAILURE', 0, old),
  job('SKIPPED', 0, newer),
]

test('a run that a newer run of its workflow replaced does not count against "not started"', () => {
  expect(parseStart(startAnswer(replacedRun()))).toBe(false)
  // Two runs in a row can be replaced.
  expect(
    parseStart(
      startAnswer([
        ...replacedRun(),
        job('CANCELLED', 0, { ...runSuite(38, { conclusion: 'CANCELLED' }), annotations: REPLACED }),
        job('CANCELLED', 0, { ...runSuite(38, { conclusion: 'CANCELLED' }), annotations: NO_WORDS }),
      ]),
    ),
  ).toBe(false)
})

test('a replaced run hides nothing that is not certain', () => {
  // The newer run is what counts: it failed for a reason of its own, ran a step, or still runs.
  expect(parseStart(startAnswer([...replacedRun(), job('FAILURE', 0, { ...runSuite(40), annotations: NO_WORDS })]))).toBe(true)
  expect(parseStart(startAnswer([...replacedRun(), job('SUCCESS', 5, runSuite(40))]))).toBe(true)
  expect(parseStart(startAnswer([...replacedRun(), job(null, 0, { ...runSuite(40), status: 'QUEUED' })]))).toBeNull()
  // A job of the replaced run failed by itself, or had run a step.
  expect(parseStart(startAnswer([...replacedRun(), job('FAILURE', 0, { ...runSuite(39), annotations: NO_WORDS })]))).toBe(true)
  expect(parseStart(startAnswer([...replacedRun(), job('CANCELLED', 2, runSuite(39))]))).toBe(true)
  // Cancelled by hand: no job of it carries GitHub's words.
  expect(
    parseStart(startAnswer([job('FAILURE', 0, runSuite(40)), job('CANCELLED', 0, { ...runSuite(39), annotations: NO_WORDS })])),
  ).toBe(true)
  for (const message of ['The run was canceled by @alex.', 'Canceling since the runner was lost']) {
    expect(
      parseStart(
        startAnswer([
          job('FAILURE', 0, runSuite(40)),
          job('CANCELLED', 0, { ...runSuite(39), annotations: { nodes: [{ message }] } }),
        ]),
      ),
    ).toBe(true)
  }
  // GitHub did not refuse the newer run: it skipped everything, or ended without a step.
  for (const conclusion of ['SKIPPED', 'STALE', 'NEUTRAL', 'SUCCESS']) {
    expect(
      parseStart(
        startAnswer([
          job('FAILURE', 0, runSuite(7, {}, { workflow: { id: 'lint' } })),
          job('CANCELLED', 0, { ...runSuite(39), annotations: REPLACED }),
          job(conclusion, 0, runSuite(40)),
        ]),
      ),
    ).toBe(true)
  }
  // The words of another run do not speak for this one.
  expect(
    parseStart(
      startAnswer([...replacedRun(), job('CANCELLED', 0, { ...runSuite(38, { conclusion: 'CANCELLED' }), annotations: NO_WORDS })]),
    ),
  ).toBe(true)
  // No newer run, or only one of another workflow or event.
  expect(parseStart(startAnswer(replacedRun(runSuite(39), runSuite(38))))).toBe(true)
  expect(parseStart(startAnswer(replacedRun(runSuite(39), runSuite(40, {}, { workflow: { id: 'other' } }))))).toBe(true)
  expect(parseStart(startAnswer(replacedRun(runSuite(39), runSuite(40, {}, { event: 'push' }))))).toBe(true)
  // The run as a whole was not cancelled, or what it is cannot be read.
  expect(parseStart(startAnswer(replacedRun(runSuite(39, { conclusion: 'FAILURE' }))))).toBe(true)
  expect(parseStart(startAnswer(replacedRun(runSuite(39, { workflowRun: null }))))).toBe(true)
  expect(parseStart(startAnswer(replacedRun(runSuite(39, { conclusion: null }))))).toBe(true)
  expect(parseStart(startAnswer(replacedRun(runSuite(39, { id: undefined }))))).toBe(true)
  for (const unread of [{ workflow: { id: '' } }, { event: '' }]) {
    expect(parseStart(startAnswer(replacedRun(runSuite(39, {}, unread), runSuite(40, {}, unread))))).toBe(true)
  }
  expect(parseStart(startAnswer([...replacedRun(), job('CANCELLED', 0, { ...runSuite(39), steps: null })]))).toBe(true)
  // Nothing but a replaced run failed: that is not "not started".
  expect(
    parseStart(
      startAnswer([job('CANCELLED', 0, { ...runSuite(39), annotations: REPLACED }), job('SKIPPED', 0, runSuite(40))]),
    ),
  ).toBe(true)
})

test('a pull request whose replaced run was followed by one that passed is green', () => {
  // GitHub's sum at the pull request leaves the replaced run out; its suite is still listed.
  const suite = (conclusion: string) => ({ status: 'COMPLETED', conclusion, app: { slug: 'github-actions' } })
  const commit = {
    statusCheckRollup: { state: 'SUCCESS' },
    checkSuites: { nodes: [suite('SUCCESS'), suite('CANCELLED'), suite('SUCCESS')] },
  }
  const node = { number: 3, title: 't', state: 'OPEN', headRefName: 'b', headRefOid: 'new' }
  const answer = {
    data: {
      r0: {
        mergedPulls: { nodes: [] },
        openPulls: { nodes: [{ ...node, commits: { nodes: [{ commit }] } }] },
        refs: { nodes: [] },
      },
    },
  }

  expect(parseRepos(answer, ['a']).a?.prs[0]?.checks).toBe('SUCCESS')
})

test('a start answer that cannot be read is no answer', () => {
  expect(parseStart('not json')).toBeNull()
  expect(parseStart('{}')).toBeNull()
  expect(parseStart('{"data":{"repository":null}}')).toBeNull()
  expect(parseStart('{"data":{"repository":{"object":null}}}')).toBeNull()
  expect(parseStart('{"data":{"repository":{"object":{"statusCheckRollup":null}}}}')).toBeNull()
  expect(parseStart('{"data":{"repository":{"object":{"statusCheckRollup":{"contexts":{"nodes":7}}}}}}')).toBeNull()
})

test('checks are asked of the open pull requests only', () => {
  const query = buildQuery('o', ['a'])
  const lists = query.slice(0, query.indexOf('refs(refPrefix'))
  const [merged = '', open = ''] = lists.split('openPulls:')

  // By their last change, so a merge is always among the first, however old
  // the pull request is.
  expect(merged).toContain('mergedPulls: pullRequests(first: 100, states: MERGED, orderBy: {field: UPDATED_AT, direction: DESC})')
  expect(merged).not.toContain('statusCheckRollup')
  expect(open).toContain('states: OPEN')
  expect(open).toContain('statusCheckRollup')
})

test('the open pull requests come first, then the merged ones, each the newest first', () => {
  const node = (number: number, state: string) => ({ number, title: `t${number}`, state, headRefName: 'b' })
  const answer = {
    data: {
      r0: block({
        // An old one that was merged last stands first in GitHub's list.
        mergedPulls: { nodes: [node(1, 'MERGED'), node(4, 'MERGED')] },
        openPulls: { nodes: [node(5, 'OPEN'), node(2, 'OPEN')] },
      }),
    },
  }

  expect(parseRepos(answer, ['a']).a?.prs.map(one => [one.number, one.state])).toEqual([
    [5, 'OPEN'],
    [2, 'OPEN'],
    [4, 'MERGED'],
    [1, 'MERGED'],
  ])
})

test('a pull request in both lists reads as merged', () => {
  const commits = { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] }
  const node = { number: 3, title: 't', headRefName: 'b', headRefOid: 'new' }
  const answer = {
    data: {
      r0: block({
        mergedPulls: { nodes: [{ ...node, state: 'MERGED', mergedAt: '2026-11-12T07:00:00Z' }] },
        openPulls: { nodes: [{ ...node, state: 'OPEN', commits }] },
      }),
    },
  }
  const prs = parseRepos(answer, ['a']).a?.prs ?? []

  expect(prs.length).toBe(1)
  expect(prs[0]).toMatchObject({ state: 'MERGED', checks: null })
})

test('the query asks whether the default branch holds a workflow, in a way that cannot fail the read', () => {
  // `object(expression:)` answers null for a missing folder; `file(path:)`
  // would make GitHub fail the whole answer.
  expect(buildQuery('o', ['a'])).toContain('workflows: object(expression: "HEAD:.github/workflows")')
})

test('the query asks for the default branch, its latest checks and the base of each open pull request', () => {
  const query = buildQuery('o', ['a'])
  const open = query.slice(query.indexOf('openPulls:'), query.indexOf('refs(refPrefix'))

  expect(query).toContain('defaultBranchRef { name target { ... on Commit { statusCheckRollup { state } } } }')
  expect(open).toContain('baseRefName')
})

test('an open pull request carries whether its repository has anything that runs checks, as far as GitHub said', () => {
  const commits = { nodes: [{ commit: { statusCheckRollup: null } }] }
  const node = { number: 3, title: 't', state: 'OPEN', headRefName: 'b', headRefOid: 'new' }
  const branch = (rollup: unknown = null, name = 'main') => ({ name, target: { statusCheckRollup: rollup } })
  const read = (workflows?: unknown, defaultBranchRef: unknown = branch(), baseRefName: unknown = 'main') =>
    parseRepos(
      {
        data: {
          r0: {
            mergedPulls: { nodes: [{ ...node, number: 2, state: 'MERGED' }] },
            openPulls: { nodes: [{ ...node, commits, baseRefName }] },
            refs: { nodes: [] },
            defaultBranchRef,
            ...(workflows === undefined ? {} : { workflows }),
          },
        },
      },
      ['a'],
    ).a?.prs ?? []
  const tree = (...entries: [string, string][]) => ({ entries: entries.map(([name, type]) => ({ name, type })) })
  const isUnknown = (prs: { hasChecks?: boolean }[], at = 0) => !('hasChecks' in (prs[at] ?? {}))

  expect(read(null)[0]?.hasChecks).toBe(false)
  expect(read(tree(['ci.yml', 'blob']))[0]?.hasChecks).toBe(true)
  expect(read(tree(['README.md', 'blob'], ['old', 'tree'], ['test.yaml', 'blob']))[0]?.hasChecks).toBe(true)
  // GitHub runs only .yml and .yaml files straight in the folder.
  expect(read(tree(['README.md', 'blob'], ['old.yml', 'tree']))[0]?.hasChecks).toBe(false)
  expect(read(tree())[0]?.hasChecks).toBe(false)
  // Checks on the default branch come from somewhere else (another CI, an app).
  expect(read(null, branch({ state: 'SUCCESS' }))[0]?.hasChecks).toBe(true)
  // Not asked, or an answer of the wrong shape: not known.
  expect(isUnknown(read())).toBe(true)
  expect(isUnknown(read({ entries: 7 }))).toBe(true)
  expect(isUnknown(read('x'))).toBe(true)
  expect(isUnknown(read(null, null))).toBe(true)
  expect(isUnknown(read(null, { name: 'main' }))).toBe(true)
  // The workflows read are the default branch's: for another base, or none named, a no is not known.
  expect(isUnknown(read(null, branch(), 'release'))).toBe(true)
  expect(isUnknown(read(null, branch(), null))).toBe(true)
  expect(read(tree(['ci.yml', 'blob']), branch(), 'release')[0]?.hasChecks).toBe(true)
  // A merged one does not carry it: nothing asks.
  expect(isUnknown(read(null), 1)).toBe(true)
})

test('a pull request touches workflows when it changes a file in .github/workflows', () => {
  const files = (paths: string[], changedFiles = paths.length) =>
    JSON.stringify({ files: paths.map(path => ({ path })), changedFiles })

  expect(parseTouchesWorkflows(files(['src/a.py', '.github/workflows/ci.yml']))).toBe(true)
  expect(parseTouchesWorkflows(files(['.github/workflows/scripts/x.sh']))).toBe(true)
  expect(parseTouchesWorkflows(files(['src/a.py', '.github/dependabot.yml', 'workflows/ci.yml']))).toBe(false)
  expect(parseTouchesWorkflows(files([]))).toBe(false)
  // GitHub lists at most 100 files: with more, the rest may hold one.
  expect(parseTouchesWorkflows(files(['src/a.py'], 101))).toBe(true)
  expect(parseTouchesWorkflows('not json')).toBeNull()
  expect(parseTouchesWorkflows('{"files":7}')).toBeNull()
})

test('more than one page of open pull requests or branches is read to the end, in one call per page', async () => {
  const open = (number: number) => ({ number, title: `t${number}`, state: 'OPEN', headRefName: `b${number}` })
  const queries: string[] = []
  const run: Run = async argv => {
    const query = String(argv.at(-1))
    queries.push(query)
    const data = query.includes('r0: ')
      ? {
          r0: block({
            openPulls: { pageInfo: { hasNextPage: true, endCursor: 'open-1' }, nodes: [open(9)] },
            refs: { pageInfo: { hasNextPage: true, endCursor: 'refs-1' }, nodes: [{ name: 'fix/a' }] },
            releases: { nodes: [] },
          }),
          r1: block({ releases: { nodes: [] } }),
        }
      : query.includes('"open-1"')
        ? {
            p0: { openPulls: { pageInfo: { hasNextPage: true, endCursor: 'open-2' }, nodes: [open(8)] } },
            p1: { refs: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'fix/z' }] } },
          }
        : { p0: { openPulls: { pageInfo: { hasNextPage: false }, nodes: [open(7)] } } }

    return { exitCode: 0, stdout: JSON.stringify({ data }) }
  }

  const repos = await fetchAll(run, PLAN)

  expect(queries.length).toBe(3)
  expect(queries[1]).toContain('after: "refs-1"')
  expect(queries[2]).toContain('after: "open-2"')
  expect(repos.a?.prs.map(one => one.number)).toEqual([9, 8, 7])
  expect(repos.a?.branches).toEqual(['fix/a', 'fix/z'])
  expect(repos.b?.error).toBe(false)
})

test('a later page of open pull requests or branches that cannot be read makes that read a failed one', async () => {
  const more = { pageInfo: { hasNextPage: true, endCursor: 'c1' }, nodes: [] }
  // No answer, no block, a list left out, and a page that leads back to itself.
  const pages = ['no json', '{"data":{"p0":null}}', '{"data":{"p0":{"refs":null}}}', JSON.stringify({ data: { p0: { refs: more } } })]
  for (const page of pages) {
    let calls = 0
    const run: Run = async argv => {
      calls += 1

      return {
        exitCode: 0,
        stdout: String(argv.at(-1)).includes('r0: ')
          ? JSON.stringify({ data: { r0: block({ refs: more }), r1: block() } })
          : page,
      }
    }
    const repos = await fetchAll(run, { ...PLAN, projects: PLAN.projects })

    expect(repos.a?.error).toBe(true)
    expect(repos.b?.error).toBe(false)
    expect(calls < 6).toBe(true)
  }
})
