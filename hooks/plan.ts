// How a project's plan steps are judged from GitHub: which branch and pull
// request belong to a step, whether the step is done, open or not started,
// and what the project is doing. A pull request's checks come as GitHub's
// one rollup value.

import type {
  ClassifiedStep,
  Pr,
  Release,
  RepoData,
  Status,
  Step,
  StepState,
} from '../types'

export type {
  Checks,
  ClassifiedStep,
  Plan,
  Pr,
  Project,
  Release,
  RepoData,
  Status,
  StatusKind,
  Step,
  StepState,
} from '../types'

const asList = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : typeof value === 'string' ? [value] : value

// A branch belongs to a step when it starts with one of the step's prefixes
// or contains one of its texts. A step with neither never matches.
export const matches = (step: Step, branch: string): boolean =>
  asList(step.branch).some(prefix => branch.startsWith(prefix)) ||
  asList(step.contains).some(text => branch.includes(text))

// "done" in the plan covers steps merged before the repo's current history.
// A merged pull request beats an open one or a branch; a closed, unmerged
// one counts for nothing.
export const classify = (steps: Step[], data: RepoData): ClassifiedStep[] =>
  steps.map(step => {
    const hits = data.prs.filter(one => matches(step, one.headRefName))
    const merged = hits.filter(one => one.state === 'MERGED')
    const opened = hits.filter(one => one.state === 'OPEN')
    const hasBranch = [...data.branches, ...data.worktrees].some(name =>
      matches(step, name),
    )
    const state: StepState =
      step.done === true || merged.length > 0
        ? 'done'
        : opened.length > 0 || hasBranch
          ? 'active'
          : 'planned'
    const shown = opened[0] ?? merged[0]

    return {
      name: step.name,
      state,
      pr: shown ? shown.number : null,
      // The status line tells the final check apart from work left.
      ...(step.verify === true ? { verify: true as const } : {}),
    }
  })

export const ciState = (
  pr: Pr,
): 'CI failing' | 'CI green' | 'CI running' | 'no CI' => {
  if (pr.checks === 'FAILURE' || pr.checks === 'ERROR') return 'CI failing'
  if (pr.checks === 'SUCCESS') return 'CI green'

  return pr.checks === null ? 'no CI' : 'CI running'
}

// "Phase 6: numbering and job order" becomes "Phase 6" so a status stays on
// one line. Other names are already short.
export const short = (name: string): string =>
  name.startsWith('Phase ') ? (name.split(':')[0] ?? name) : name

// From this many missed reads in a row (one a minute) a card says that
// GitHub did not answer. Fewer change nothing on it: what GitHub last said
// stays, and the page's foot says how old that is.
export const MISSES_SAID = 3

export const isSilent = (data: RepoData): boolean => (data.missed ?? 0) >= MISSES_SAID

// What a project is doing, judged from what GitHub last said alone. A status
// the orchestrator reports wins over this (see model.ts).
export const derivedStatus = (steps: ClassifiedStep[], data: RepoData): Status => {
  if (data.neverRead === true) return { state: 'idle', text: 'not read yet' }

  const waiting = data.prs.find(one => one.state === 'OPEN' && !one.isDraft)
  if (waiting) {
    return { state: 'you', text: `review #${waiting.number}, ${ciState(waiting)}` }
  }

  const active = steps.find(step => step.state === 'active')
  if (active) return { state: 'working', text: short(active.name) }

  // The final check is no next step of the work: it is named only once
  // nothing else is planned, and when it is done the plan is verified.
  const upcoming = steps.find(step => step.state === 'planned' && step.verify !== true)
  if (upcoming) return { state: 'idle', text: `next: ${short(upcoming.name)}` }

  const checks = steps.filter(step => step.verify === true)
  const text =
    checks.length === 0
      ? 'plan complete'
      : checks.every(step => step.state === 'done')
        ? 'plan verified'
        : 'final check left'

  return { state: 'idle', text }
}

export const sinceItems = (
  repo: string,
  data: RepoData,
  startMs: number,
): { at: string; text: string }[] => {
  const items: { at: string; text: string }[] = []
  for (const one of data.prs) {
    if (one.mergedAt !== null && Date.parse(one.mergedAt) >= startMs) {
      items.push({ at: one.mergedAt, text: `${repo}: merged #${one.number} ${one.title}` })
    } else if (one.state === 'OPEN' && Date.parse(one.createdAt) >= startMs) {
      items.push({ at: one.createdAt, text: `${repo}: opened #${one.number} ${one.title}` })
    }
  }
  for (const release of data.releases) {
    if (release.publishedAt !== null && Date.parse(release.publishedAt) >= startMs) {
      items.push({ at: release.publishedAt, text: `${repo}: released ${release.tagName}` })
    }
  }

  return items
}

// Phase branches that no planned step claims: the plan has drifted.
export const unmatched = (steps: Step[], data: RepoData): string[] => {
  const names = new Set<string>([...data.branches, ...data.worktrees])
  for (const one of data.prs) {
    if (one.state === 'OPEN' || one.state === 'MERGED') names.add(one.headRefName)
  }

  return [...names]
    .filter(name => name.startsWith('phase/') && !steps.some(step => matches(step, name)))
    .sort()
}

export const latestReleaseOf = (releases: Release[]): Release | null =>
  releases.find(release => release.isLatest) ?? releases[0] ?? null

export const latestRelease = (releases: Release[]): string | null =>
  latestReleaseOf(releases)?.tagName ?? null
