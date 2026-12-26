// Reads every repo from GitHub in one `gh` call. The old report started
// four `gh` processes per repo; on a busy PC, once a minute, that is too much.

import type { Checks, Draft, MergeMethod, Plan, Pr, PrLook, Release, RepoData } from '../types'
import { isObject } from './util'

// How a command is run. The mod passes `$.process.run`; tests pass a fake.
export type Run = (
  argv: readonly string[],
  init?: { timeoutMs?: number },
) => Promise<{ exitCode: number; stdout: string }>

const GH_TIMEOUT_MS = 30_000
const GIT_TIMEOUT_MS = 15_000
const BRANCH_LINE = 'branch refs/heads/'
// How much of a pull request the look keeps: enough to read, small on the board.
const MAX_BODY_CHARS = 12_000
const MAX_LOOK_FILES = 40
const MAX_PATH_CHARS = 300
const METHOD_FLAGS = { MERGE: '--merge', SQUASH: '--squash', REBASE: '--rebase' } as const
const CHECKS: readonly string[] = ['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED']
// Longer than any tag in use. A draft with a longer one is not shown, and a
// click that names a longer one is not taken.
export const MAX_TAG = 200

// What is asked of a commit about its checks: GitHub's sum of the checks
// it lists, and the check suites (one per workflow run) that say whether a
// run has ended; see `commitChecks`.
const COMMIT_CHECKS = 'statusCheckRollup { state } checkSuites(first: 20) { nodes { status app { slug } } }'

const PR_FIELDS = `number title state headRefName mergedAt createdAt isDraft mergeable
        headRefOid isCrossRepository author { login }`

// What is asked of a merged one, for a repository can have very many.
export const MERGED_FIELDS = 'number title state headRefName mergedAt createdAt updatedAt'

// A list's page, after the one that ended at `after`.
const from = (after: string | null): string => (after === null ? '' : `, after: ${JSON.stringify(after)}`)

const openList = (after: string | null): string => `openPulls: pullRequests(first: 50, states: OPEN, orderBy: {field: CREATED_AT, direction: DESC}${from(after)}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        ${PR_FIELDS}
        baseRefName
        commits(last: 1) { nodes { commit { ${COMMIT_CHECKS} } } }
      }
    }`

const branchList = (after: string | null): string =>
  `refs(refPrefix: "refs/heads/", first: 100${from(after)}) { pageInfo { hasNextPage endCursor } nodes { name } }`

// The checks are asked of the open pull requests only. Asked of all of them
// they were most of the answer, nothing used them, and the query took most
// of the ten seconds GitHub gives it. The merged ones come by their last
// change, so a merge is on the first page however old the pull request is;
// pulls.ts reads what lies behind that page once and keeps it. Those closed
// without a merge count for nothing and are not asked for.
const REPO_FIELDS = `
    visibility
    viewerDefaultMergeMethod
    mergedPulls: pullRequests(first: 100, states: MERGED, orderBy: {field: UPDATED_AT, direction: DESC}) {
      pageInfo { hasNextPage }
      nodes { ${MERGED_FIELDS} }
    }
    ${openList(null)}
    ${branchList(null)}
    workflows: object(expression: "HEAD:.github/workflows") { ... on Tree { entries { name type } } }
    defaultBranchRef { name target { ... on Commit { statusCheckRollup { state } } } }
    releases(first: 20, orderBy: {field: CREATED_AT, direction: DESC}) {
      nodes { tagName publishedAt isDraft isLatest tagCommit { oid ${COMMIT_CHECKS} } }
    }`

// One aliased block per repo (r0, r1, ...), so one request covers them all.
export const buildQuery = (owner: string, repos: string[]): string => {
  const blocks = repos.map(
    (repo, index) =>
      `  r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {${REPO_FIELDS}\n  }`,
  )

  return `query {\n${blocks.join('\n')}\n}`
}

// The page of merged pull requests the minute's query read, by the last
// change of its first and its last one.
export type MergedPage = { newest: string; oldest: string }
// A repo as one query reads it. `page` is there only when it has more merged
// pull requests than that page, which pulls.ts then adds.
export type FreshRepo = RepoData & { page?: MergedPage }

const failed = (): FreshRepo => ({
  error: true,
  prs: [],
  branches: [],
  worktrees: [],
  releases: [],
  visibility: 'UNKNOWN',
  mergeMethod: 'MERGE',
})

export const failedRepos = (repos: string[]): Record<string, FreshRepo> =>
  Object.fromEntries(repos.map(repo => [repo, failed()]))

type Loose = Record<string, unknown>

const nodesOf = (value: unknown): Loose[] =>
  isObject(value) && Array.isArray(value.nodes) ? value.nodes.filter(isObject) : []

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const textOrNull = (value: unknown): string | null =>
  typeof value === 'string' ? value : null

// The checks of a commit, as everything here reads them: the wake-up, the
// ready line and its Merge button, the card, and Publish. GitHub's sum
// covers only the jobs it lists, and a job that waits for others is not
// listed until they end, so the sum can read SUCCESS while a run goes on.
// So while any run of GitHub Actions on the commit has not completed, the
// checks are still running, whatever the sum says. Other apps' suites can
// stay queued for ever and count for nothing; a commit with no suites reads
// as its sum alone.
const commitChecks = (commit: unknown): Checks => {
  if (!isObject(commit)) return null

  const isRunning = nodesOf(commit.checkSuites).some(
    one => isObject(one.app) && one.app.slug === 'github-actions' && one.status !== 'COMPLETED',
  )
  if (isRunning) return 'PENDING'
  const rollup = commit.statusCheckRollup
  const state = isObject(rollup) ? rollup.state : null

  return typeof state === 'string' && CHECKS.includes(state) ? (state as Checks) : null
}

const prOf = (node: Loose): Pr => ({
  number: typeof node.number === 'number' ? node.number : 0,
  title: text(node.title),
  state: node.state === 'MERGED' ? 'MERGED' : node.state === 'OPEN' ? 'OPEN' : 'CLOSED',
  headRefName: text(node.headRefName),
  mergedAt: textOrNull(node.mergedAt),
  createdAt: text(node.createdAt),
  isDraft: node.isDraft === true,
  checks: commitChecks(nodesOf(node.commits)[0]?.commit),
  // GitHub answers UNKNOWN while it is still working it out; that is not a no.
  mergeable:
    node.mergeable === 'MERGEABLE' ? true : node.mergeable === 'CONFLICTING' ? false : null,
  headOid: text(node.headRefOid),
  isCrossRepository: node.isCrossRepository === true,
  author: (isObject(node.author) ? text(node.author.login) : '') || 'unknown',
})

// A merged one, as GitHub or the store gives it.
export const mergedOf = (node: Loose): Pr => ({ ...prOf(node), state: 'MERGED' })

export const newestFirst = (a: Pr, b: Pr): number => b.number - a.number

// Whether anything runs checks in a repository: a workflow on the default
// branch, or checks on its latest commit, which another CI or an app may
// post. GitHub runs the .yml and .yaml files straight in .github/workflows.
// A missing folder reads null, a plain no; `object(expression:)` is asked
// rather than `file(path:)`, which fails the whole answer for it. Anything
// else is not known (undefined).
const WORKFLOW_FILE = /\.ya?ml$/

const hasWorkflowFile = (block: Loose): boolean | undefined => {
  if (!('workflows' in block)) return undefined
  const tree = block.workflows
  if (tree === null) return false
  if (!isObject(tree) || !Array.isArray(tree.entries)) return undefined

  return tree.entries.some(
    entry => isObject(entry) && entry.type === 'blob' && WORKFLOW_FILE.test(text(entry.name)),
  )
}

const hasChecksOf = (block: Loose): { hasChecks: boolean | undefined; branch: string } => {
  const ref = isObject(block.defaultBranchRef) ? block.defaultBranchRef : null
  const branch = ref === null ? '' : text(ref.name)
  const target = ref !== null && isObject(ref.target) ? ref.target : null
  const hasOther = target === null || !('statusCheckRollup' in target) ? undefined : target.statusCheckRollup !== null
  const hasFile = hasWorkflowFile(block)
  if (hasFile === true || hasOther === true) return { hasChecks: true, branch }

  const isKnown = hasFile !== undefined && hasOther !== undefined && branch !== ''

  return { hasChecks: isKnown ? false : undefined, branch }
}

const methodOf = (value: unknown): MergeMethod =>
  value === 'SQUASH' || value === 'REBASE' ? value : 'MERGE'

// A drafted release with the checks of the commit its tag points at. A
// draft whose commit ran no checks has none: the page then offers no Publish
// button for it. A draft whose tag does not exist yet is marked; its checks
// are those of its target, which `withTargets` adds. The commit is kept, so
// that GitHub can be asked whether checks that failed there ever started.
const draftOf = (node: Loose): Draft => {
  const commit = isObject(node.tagCommit) ? node.tagCommit : null
  const oid = commit === null ? '' : text(commit.oid)

  return {
    tagName: text(node.tagName),
    checks: commitChecks(commit),
    ...(oid === '' ? {} : { oid }),
    ...(commit === null ? { hasTag: false as const } : {}),
  }
}

const releaseOf = (node: Loose): Release => ({
  tagName: text(node.tagName),
  publishedAt: textOrNull(node.publishedAt),
  isLatest: node.isLatest === true,
})

const isList = (value: unknown): boolean => isObject(value) && Array.isArray(value.nodes)

const hasMore = (list: unknown): boolean =>
  isObject(list) && isObject(list.pageInfo) && list.pageInfo.hasNextPage === true

const repoOf = (block: unknown): FreshRepo => {
  // A list GitHub left out is not an empty one: the read failed, and what
  // was known before stays.
  if (!isObject(block) || ![block.mergedPulls, block.openPulls, block.refs].every(isList)) return failed()

  const mergedNodes = nodesOf(block.mergedPulls)
  // GitHub lists them by their last change.
  const merged = mergedNodes.map(mergedOf).sort(newestFirst)
  // Whether the repository has anything that runs checks goes with an open
  // one's checks: without checks a pull request may be ready only where
  // nothing would run them.
  const repo = hasChecksOf(block)
  const openOf = (node: Loose): Pr => {
    // What was read is the default branch's. Into another base, a no is
    // not known: that branch may have workflows of its own.
    const hasChecks =
      repo.hasChecks === false && text(node.baseRefName) !== repo.branch ? undefined : repo.hasChecks

    return hasChecks === undefined ? prOf(node) : { ...prOf(node), hasChecks }
  }
  // One in both lists was merged between them.
  const open = nodesOf(block.openPulls)
    .filter(node => node.state === 'OPEN' && !merged.some(one => one.number === node.number))
    .map(openOf)
  const releases = nodesOf(block.releases)
    .filter(node => node.isDraft !== true)
    .map(releaseOf)

  return {
    error: false,
    prs: [...open, ...merged],
    branches: nodesOf(block.refs)
      .map(node => text(node.name))
      .filter(name => name !== '' && name !== 'main'),
    worktrees: [],
    releases,
    // A draft under the tag of a release that is out already is left out:
    // gh would find the published one by that tag and change nothing.
    drafts: nodesOf(block.releases)
      .filter(node => node.isDraft === true)
      .map(draftOf)
      .filter(
        draft =>
          draft.tagName !== '' &&
          draft.tagName.length <= MAX_TAG &&
          !releases.some(release => release.tagName === draft.tagName),
      ),
    visibility: text(block.visibility) || 'UNKNOWN',
    mergeMethod: methodOf(block.viewerDefaultMergeMethod),
    ...(hasMore(block.mergedPulls)
      ? { page: { newest: text(mergedNodes[0]?.updatedAt), oldest: text(mergedNodes.at(-1)?.updatedAt) } }
      : {}),
  }
}

// Only a full commit id counts as a target: for a branch GitHub would tag
// whatever it points at by the time of the click, not what was checked.
const FULL_OID = /^[0-9a-f]{40}$/

// The release flow that makes the tag only on publish leaves GitHub's
// GraphQL API without the draft's commit: only REST names its target.
// Read-only, and asked only for a repo with such a draft.
export const releasesArgv = (owner: string, repo: string): readonly string[] => [
  'gh',
  'api',
  `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=20`,
]

// The full commit each tagless draft targets, by tag. A tag that two drafts
// share with different targets gets none: which one gh publishes is not known.
export const parseTargets = (stdout: string): Record<string, string> => {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return {}
  }
  if (!Array.isArray(value)) return {}

  const seen = new Map<string, string>()
  for (const one of value.filter(isObject).filter(release => release.draft === true)) {
    const tag = text(one.tag_name)
    const target = text(one.target_commitish)
    seen.set(tag, seen.has(tag) && seen.get(tag) !== target ? '' : target)
  }

  return Object.fromEntries([...seen].filter(([tag, target]) => tag !== '' && FULL_OID.test(target)))
}

// The checks of the targeted commits, one alias each (t0, t1, ...), in one
// call. Each commit is a full id by then; names are quoted as in `buildQuery`.
export const buildTargetQuery = (owner: string, wanted: { repo: string; oid: string }[]): string => {
  const blocks = wanted.map(
    (one, index) =>
      `  t${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(one.repo)}) { object(oid: ${JSON.stringify(one.oid)}) { ... on Commit { oid ${COMMIT_CHECKS} } } }`,
  )

  return `query {\n${blocks.join('\n')}\n}`
}

const draftKeyOf = (repo: string, tag: string): string => `${repo}\n${tag}`

// Gives each draft without a tag its target commit and that commit's checks,
// read as for any other commit. Never throws: whatever cannot be read for
// certain leaves the draft without checks, and so without a Publish button.
const withTargets = async (
  run: Run,
  owner: string,
  repos: Record<string, FreshRepo>,
): Promise<Record<string, FreshRepo>> => {
  const wanted: { repo: string; tag: string; oid: string }[] = []
  for (const [repo, data] of Object.entries(repos)) {
    const tagless = (data.drafts ?? []).filter(draft => draft.hasTag === false)
    if (data.error || tagless.length === 0) continue
    try {
      const ran = await run(releasesArgv(owner, repo), { timeoutMs: GH_TIMEOUT_MS })
      if (ran.exitCode !== 0) continue
      const targets = parseTargets(ran.stdout)
      for (const draft of tagless) {
        const oid = targets[draft.tagName]
        if (oid !== undefined) wanted.push({ repo, tag: draft.tagName, oid })
      }
    } catch {
      continue
    }
  }
  if (wanted.length === 0) return repos

  let data: Loose
  try {
    const ran = await run(['gh', 'api', 'graphql', '-f', `query=${buildTargetQuery(owner, wanted)}`], {
      timeoutMs: GH_TIMEOUT_MS,
    })
    const answer: unknown = JSON.parse(ran.stdout)
    if (!isObject(answer) || !isObject(answer.data)) return repos
    data = answer.data
  } catch {
    return repos
  }

  const found = new Map<string, Draft>()
  for (const [index, one] of wanted.entries()) {
    const block = data[`t${index}`]
    const commit = isObject(block) && isObject(block.object) ? block.object : null
    // The answer must be about the very commit asked for.
    if (commit === null || commit.oid !== one.oid) continue
    found.set(draftKeyOf(one.repo, one.tag), {
      tagName: one.tag,
      checks: commitChecks(commit),
      oid: one.oid,
      hasTag: false,
    })
  }

  return Object.fromEntries(
    Object.entries(repos).map(([repo, one]) => [
      repo,
      one.drafts === undefined
        ? one
        : {
            ...one,
            drafts: one.drafts.map(draft =>
              draft.hasTag === false ? (found.get(draftKeyOf(repo, draft.tagName)) ?? draft) : draft,
            ),
          },
    ]),
  )
}

// One of the two commands that change anything on GitHub. It only ever runs
// after a click on the page's merge button (see register.tsx). It is pinned to
// the commit the dashboard last saw: if the branch has moved since, gh
// refuses, so what gets merged is what the confirm box described.
export const mergeArgv = (
  owner: string,
  repo: string,
  pr: number,
  method: MergeMethod,
  headOid: string,
): readonly string[] => [
  'gh',
  'pr',
  'merge',
  String(pr),
  '--repo',
  `${owner}/${repo}`,
  METHOD_FLAGS[method],
  '--match-head-commit',
  headOid,
]

// The other command that changes something on GitHub: it takes one drafted
// release out of draft. It only ever runs after a click on the page's
// Publish button (see register.tsx). `--verify-tag` makes gh refuse when the
// tag is gone, where GitHub would otherwise create it on the default branch;
// gh makes that check only for a tag given with `--tag`, so the tag is given
// twice. As the release's name it stands after "--", so none can be read as
// an option. A draft whose tag does not exist yet comes with `target`, the
// commit whose checks passed: `--target` makes GitHub create the tag there,
// never on a newer head of the default branch.
export const publishArgv = (
  owner: string,
  repo: string,
  tag: string,
  target?: string,
): readonly string[] => [
  'gh',
  'release',
  'edit',
  '--repo',
  `${owner}/${repo}`,
  '--draft=false',
  `--tag=${tag}`,
  ...(target === undefined ? ['--verify-tag'] : [`--target=${target}`]),
  '--',
  tag,
]

// What one pull request says and changes. Asked once per pull request and
// commit: it answers whether the changelog entry is there, and fills the
// look into the pull request in the project's window.
export const lookArgv = (owner: string, repo: string, pr: number): readonly string[] => [
  'gh',
  'pr',
  'view',
  String(pr),
  '--repo',
  `${owner}/${repo}`,
  '--json',
  'body,files,additions,deletions,changedFiles',
]

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

// The look into a pull request, cut to what a window can show; null when the
// answer cannot be read. The text comes from GitHub and is shown as text only.
export const parseLook = (stdout: string): PrLook | null => {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!isObject(value) || !Array.isArray(value.files)) return null

  const files = value.files
    .filter(isObject)
    .filter(file => text(file.path) !== '')
    .map(file => ({
      path: text(file.path).slice(0, MAX_PATH_CHARS),
      additions: count(file.additions),
      deletions: count(file.deletions),
    }))

  return {
    body: text(value.body).replace(/\r\n?/g, '\n').trim().slice(0, MAX_BODY_CHARS),
    additions: count(value.additions),
    deletions: count(value.deletions),
    // GitHub lists at most 100 files; `changedFiles` is the true number.
    fileCount: Math.max(files.length, count(value.changedFiles)),
    files: files.slice(0, MAX_LOOK_FILES),
  }
}

// True when CHANGELOG.md at the top of the repo is among the changed files,
// null when the answer cannot be read.
export const parseChangelog = (stdout: string): boolean | null => {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!isObject(value) || !Array.isArray(value.files)) return null

  return value.files.some(file => isObject(file) && file.path === 'CHANGELOG.md')
}

// True when the pull request changes a file in .github/workflows, null when
// the answer cannot be read. GitHub lists at most 100 files: with more, one
// of the rest may be a workflow, so that counts as true.
export const parseTouchesWorkflows = (stdout: string): boolean | null => {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!isObject(value) || !Array.isArray(value.files)) return null

  const files = value.files.filter(isObject)

  return (
    files.some(file => text(file.path).startsWith('.github/workflows/')) ||
    count(value.changedFiles) > files.length
  )
}

// Asks which checks of one commit failed and whether their jobs ran a step.
// Owner, repo and commit go in as variables, never into the query's text.
const START_QUERY = `query($owner: String!, $name: String!, $oid: GitObjectID!) {
  repository(owner: $owner, name: $name) {
    object(oid: $oid) {
      ... on Commit {
        statusCheckRollup {
          contexts(first: 100) {
            pageInfo { hasNextPage }
            nodes {
              __typename
              ... on CheckRun {
                status conclusion
                steps(first: 1) { totalCount }
                checkSuite { id conclusion app { slug } workflowRun { event runNumber workflow { id } } }
                annotations(first: 5) { nodes { message } }
              }
              ... on StatusContext { state }
            }
          }
        }
      }
    }
  }
}`

// Asked once per pull request and commit whose checks read failed (see
// register.tsx): it tells checks that failed from checks that never started.
export const startArgv = (owner: string, repo: string, headOid: string): readonly string[] => [
  'gh',
  'api',
  'graphql',
  '-f',
  `query=${START_QUERY}`,
  '-f',
  `owner=${owner}`,
  '-f',
  `name=${repo}`,
  '-f',
  `oid=${headOid}`,
]

// How a check run ends when it did not pass and was not skipped.
const FAILED_RUNS: readonly string[] = [
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'STARTUP_FAILURE',
  'ACTION_REQUIRED',
]

// GitHub's own words on a job it did not start, as it writes them on the
// job while an account is blocked ("The job was not started because ...").
// A job that ran no step and does not carry them failed for a reason of its
// own, such as a mistake in the workflow file, and that is a real failure.
const NOT_STARTED_WORDS = /\bwas not started because\b/i

// GitHub's own words on one job of a run it cancelled because a newer run
// of the same workflow came ("Canceling since a higher priority waiting
// request for ... exists"). The run's other jobs carry no words at all.
const REPLACED_WORDS = /\bCanceling since a higher priority waiting request\b/i

const hasWords = (node: Loose, words: RegExp): boolean =>
  nodesOf(node.annotations).some(note => words.test(text(note.message)))

// The run of a workflow a job belongs to; null when it cannot be read.
const runOf = (node: Loose): { id: string; isCancelled: boolean; key: string; number: number } | null => {
  const suite = isObject(node.checkSuite) ? node.checkSuite : null
  const run = suite !== null && isObject(suite.workflowRun) ? suite.workflowRun : null
  const workflow = run !== null && isObject(run.workflow) ? text(run.workflow.id) : ''
  const event = run !== null ? text(run.event) : ''
  const id = suite !== null ? text(suite.id) : ''
  if (run === null || id === '' || workflow === '' || event === '') return null
  if (typeof run.runNumber !== 'number') return null

  return { id, isCancelled: suite?.conclusion === 'CANCELLED', key: `${event} ${workflow}`, number: run.runNumber }
}

// The runs that GitHub cancelled because a newer one replaced them, by the
// id of their suite: GitHub says so on one of the run's jobs, the run as a
// whole was cancelled, and of a newer run of the same workflow for the same
// event GitHub says that it did not start it.
const replacedRuns = (jobs: Loose[]): Set<string> => {
  const runs = jobs.map(node => ({
    run: runOf(node),
    isSaid: hasWords(node, REPLACED_WORDS),
    isRefused: FAILED_RUNS.includes(text(node.conclusion)) && isUnstartedJob(node),
  }))

  return new Set(
    runs.flatMap(({ run, isSaid }) =>
      run !== null &&
      isSaid &&
      run.isCancelled &&
      runs.some(
        other =>
          other.isRefused && other.run !== null && other.run.key === run.key && other.run.number > run.number,
      )
        ? [run.id]
        : [],
    ),
  )
}

const stepsOf = (node: Loose): unknown => (isObject(node.steps) ? node.steps.totalCount : null)

// A job of GitHub Actions that GitHub ended before anything of the workflow
// ran: no step at all, and GitHub says on the job that it did not start it.
const isUnstartedJob = (node: Loose): boolean => {
  const suite = isObject(node.checkSuite) ? node.checkSuite : null
  const app = suite !== null && isObject(suite.app) ? suite.app : null

  return (
    node.__typename === 'CheckRun' &&
    app?.slug === 'github-actions' &&
    stepsOf(node) === 0 &&
    hasWords(node, NOT_STARTED_WORDS)
  )
}

// Did any of a commit's checks start? False only when that is certain: no
// job ran a single step, every job has ended, and every failed check is a
// job of GitHub Actions that GitHub says it did not start (or one cancelled
// with a run that a newer run replaced). True for everything else that can
// be read, so a doubt never hides a real failure.
// Null when the answer cannot be read, or while a job has not ended yet:
// what it will do is not known.
export const parseStart = (stdout: string): boolean | null => {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return null
  }
  const data = isObject(value) && isObject(value.data) ? value.data : null
  const repository = data !== null && isObject(data.repository) ? data.repository : null
  const commit = repository !== null && isObject(repository.object) ? repository.object : null
  const rollup = commit !== null && isObject(commit.statusCheckRollup) ? commit.statusCheckRollup : null
  const contexts = rollup !== null && isObject(rollup.contexts) ? rollup.contexts : null
  if (contexts === null || !Array.isArray(contexts.nodes)) return null
  // More checks than were asked for: what the rest did is not known.
  if (isObject(contexts.pageInfo) && contexts.pageInfo.hasNextPage === true) return true

  const runs = nodesOf(contexts).filter(node => node.__typename === 'CheckRun')
  // A job that ran a step means GitHub does start jobs here: whatever
  // failed beside it is a failure to look at.
  if (runs.some(node => typeof stepsOf(node) === 'number' && (stepsOf(node) as number) > 0)) {
    return true
  }
  // A job that is queued or running may still run and fail.
  if (runs.some(node => typeof node.status === 'string' && node.status !== 'COMPLETED')) return null

  const replaced = replacedRuns(runs)
  const isReplaced = (node: Loose): boolean => {
    const run = runOf(node)

    return node.conclusion === 'CANCELLED' && stepsOf(node) === 0 && run !== null && replaced.has(run.id)
  }
  const failed = nodesOf(contexts).filter(node =>
    node.__typename === 'StatusContext'
      ? node.state === 'FAILURE' || node.state === 'ERROR'
      : FAILED_RUNS.includes(text(node.conclusion)) && !isReplaced(node),
  )

  return failed.length === 0 || failed.some(node => !isUnstartedJob(node))
}

// Never throws: GitHub's answer is outside our control, and a bad one must
// count as a missed read, not stop the dashboard.
export const parseRepos = (answer: unknown, repos: string[]): Record<string, FreshRepo> => {
  const data = isObject(answer) && isObject(answer.data) ? answer.data : null
  if (data === null) return failedRepos(repos)

  return Object.fromEntries(repos.map((repo, index) => [repo, repoOf(data[`r${index}`])]))
}

// One list of one repo from where its last page ended: `list` is the query's
// text for it, `name` the name it has there.
export type Wanted = { repo: string; name: string; list: string; after: string | null }
// A page and the cursor of the next one, null at the end of the list.
export type Page = { nodes: Loose[]; next: string | null }

// Reads a page of each wanted list (p0, p1, ...) in one call. Never throws:
// null stands for a page that could not be read, also in a part of its
// entries, and for one that names no way on or leads back to where it began.
export const readPages = async (run: Run, owner: string, wanted: Wanted[]): Promise<(Page | null)[]> => {
  const blocks = wanted.map(
    (one, index) =>
      `  p${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(one.repo)}) { ${one.list} }`,
  )
  let data: Loose = {}
  try {
    const ran = await run(['gh', 'api', 'graphql', '-f', `query=query {\n${blocks.join('\n')}\n}`], {
      timeoutMs: GH_TIMEOUT_MS,
    })
    const answer: unknown = JSON.parse(ran.stdout)
    if (isObject(answer) && isObject(answer.data)) data = answer.data
  } catch {
    // No page was read.
  }

  return wanted.map((one, index) => {
    const block = data[`p${index}`]
    const list = isObject(block) ? block[one.name] : null
    if (!isObject(list) || !Array.isArray(list.nodes) || !isObject(list.pageInfo)) return null
    if (!list.nodes.every(isObject)) return null
    if (list.pageInfo.hasNextPage !== true) return { nodes: nodesOf(list), next: null }
    const next = text(list.pageInfo.endCursor)

    return next === '' || next === one.after ? null : { nodes: nodesOf(list), next }
  })
}

// The lists every read needs whole: what is open, and the branches.
const WHOLE_LISTS = { openPulls: openList, refs: branchList } as const

// Reads those of the lists that are longer than a page to their end. A repo
// where that fails counts as not read, so nothing is taken for gone that was
// only on a later page.
const withWholeLists = async (
  run: Run,
  owner: string,
  repos: string[],
  answer: unknown,
): Promise<unknown> => {
  if (!isObject(answer) || !isObject(answer.data)) return answer

  const data: Loose = { ...answer.data }
  type Open = { alias: string; repo: string; name: keyof typeof WHOLE_LISTS; after: string | null }
  let open = repos.flatMap((repo, index): Open[] => {
    const alias = `r${index}`
    const block = data[alias]
    if (!isObject(block)) return []

    return (Object.keys(WHOLE_LISTS) as Open['name'][]).flatMap(name => {
      const list = block[name]
      if (!hasMore(list) || !isObject(list) || !isObject(list.pageInfo)) return []

      return [{ alias, repo, name, after: text(list.pageInfo.endCursor) }]
    })
  })
  while (open.length > 0) {
    const pages = await readPages(
      run,
      owner,
      open.map(one => ({ repo: one.repo, name: one.name, list: WHOLE_LISTS[one.name](one.after), after: one.after })),
    )
    open = open.flatMap((one, index): Open[] => {
      const page = pages[index] ?? null
      const block = data[one.alias]
      if (page === null || !isObject(block)) {
        data[one.alias] = null

        return []
      }
      data[one.alias] = { ...block, [one.name]: { nodes: [...nodesOf(block[one.name]), ...page.nodes] } }

      return page.next === null ? [] : [{ ...one, after: page.next }]
    })
    // The other list of a repo that failed is not needed any more.
    open = open.filter(one => data[one.alias] !== null)
  }

  return { ...answer, data }
}

export const fetchAll = async (run: Run, plan: Plan): Promise<Record<string, FreshRepo>> => {
  const repos = plan.projects.map(project => project.repo)
  let parsed: Record<string, FreshRepo>
  try {
    const ran = await run(
      ['gh', 'api', 'graphql', '-f', `query=${buildQuery(plan.owner, repos)}`],
      { timeoutMs: GH_TIMEOUT_MS },
    )
    // The exit code is not checked on purpose: when one repo cannot be found
    // gh exits 1 but still prints the others. Whatever lacks data fails below.
    parsed = parseRepos(await withWholeLists(run, plan.owner, repos, JSON.parse(ran.stdout)), repos)
  } catch {
    return failedRepos(repos)
  }

  return withTargets(run, plan.owner, parsed)
}

// Branches checked out in the local clone and its worktrees: work there
// counts as active before it is pushed.
export const worktreeBranches = async (run: Run, clone: string): Promise<string[]> => {
  try {
    const ran = await run(['git', '-C', clone, 'worktree', 'list', '--porcelain'], {
      timeoutMs: GIT_TIMEOUT_MS,
    })
    if (ran.exitCode !== 0) return []

    return ran.stdout
      .split(/\r?\n/)
      .filter(line => line.startsWith(BRANCH_LINE))
      .map(line => line.slice(BRANCH_LINE.length))
      .filter(name => name !== 'main')
  } catch {
    return []
  }
}
