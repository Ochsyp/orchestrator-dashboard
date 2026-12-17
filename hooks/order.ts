// Which project goes next: the one with the fewest steps it can work on now,
// unless the user said otherwise on its card. A step can wait for another step, of another
// project or of its own; while it waits it is skipped, and the project goes
// on with its next step that does not wait.
// A plan's final check (a step with `verify`) is not work left: with only it
// open the plan counts as finished, and with it done as verified.
// Pure rules: a plan, the classified steps and the priorities in, an order out.

import type { ClassifiedStep, Plan, Priority, QueueEntry, QueueGroup, WaitsFor } from '../types'

const GROUP_ORDER: readonly QueueGroup[] = ['first', 'auto', 'waiting', 'hold', 'finished']

const asList = (value: WaitsFor | WaitsFor[] | undefined): WaitsFor[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value]

// A step is known by its project and its name. The separator cannot occur
// in either, so two different steps never share a key.
const keyOf = (repo: string, step: string): string => `${repo}\u0000${step}`

type Edge = { repo: string; name: string; to: WaitsFor }

// Every wait the plan states, checked: the ones that can be followed, and a
// line for each one that cannot (unknown project or step, itself, a circle).
const checkedWaits = (plan: Plan): { edges: Edge[]; problems: string[] } => {
  const known = new Map<string, Set<string>>(
    plan.projects.map(project => [project.repo, new Set(project.steps.map(step => step.name))]),
  )
  const problems: string[] = []
  const usable: Edge[] = []

  for (const project of plan.projects) {
    for (const step of project.steps) {
      for (const to of asList(step.waitsFor)) {
        const says = `${project.repo}: "${step.name}"`
        const steps = known.get(to.repo)
        if (steps === undefined) {
          problems.push(`${says} waits for the unknown project "${to.repo}"`)
        } else if (!steps.has(to.step)) {
          problems.push(`${says} waits for "${to.step}", which ${to.repo} does not plan`)
        } else if (to.repo === project.repo && to.step === step.name) {
          problems.push(`${says} waits for itself`)
        } else {
          usable.push({ repo: project.repo, name: step.name, to })
        }
      }
    }
  }

  // A step is in a circle when following the waits from it leads back to it.
  const next = new Map<string, string[]>()
  for (const edge of usable) {
    const from = keyOf(edge.repo, edge.name)
    next.set(from, [...(next.get(from) ?? []), keyOf(edge.to.repo, edge.to.step)])
  }
  const reaches = (from: string, goal: string): boolean => {
    const seen = new Set<string>()
    const open = [...(next.get(from) ?? [])]
    while (open.length > 0) {
      const at = open.pop() as string
      if (at === goal) return true
      if (seen.has(at)) continue

      seen.add(at)
      open.push(...(next.get(at) ?? []))
    }

    return false
  }
  const circular = new Set<string>()
  for (const from of next.keys()) {
    if (reaches(from, from)) circular.add(from)
  }
  for (const project of plan.projects) {
    for (const step of project.steps) {
      if (circular.has(keyOf(project.repo, step.name))) {
        problems.push(`${project.repo}: "${step.name}" is part of a circle of waiting steps`)
      }
    }
  }

  return {
    edges: usable.filter(edge => !circular.has(keyOf(edge.repo, edge.name))),
    problems,
  }
}

// A plan with a second final check, or one before other steps, still works:
// each is left out of the work left. The plan check says so, so it gets fixed.
const checkedVerify = (plan: Plan): string[] =>
  plan.projects.flatMap(project => {
    const marked = project.steps.filter(step => step.verify === true)
    if (marked.length > 1) {
      return [
        `${project.repo}: more than one step is marked verify (${marked.map(step => `"${step.name}"`).join(', ')})`,
      ]
    }
    const only = marked[0]

    return only !== undefined && project.steps.at(-1) !== only
      ? [`${project.repo}: the verify step "${only.name}" is not the last step`]
      : []
  })

export const queueOf = (
  plan: Plan,
  classified: Record<string, ClassifiedStep[]>,
  priorities: Record<string, Priority>,
  // The projects whose steps are not known (never read from GitHub). A wait
  // for one of their steps may be over already.
  unread: ReadonlySet<string> = new Set(),
  // The projects with an open pull request: that pull request decides what
  // they wait for, not their next step.
  withPr: ReadonlySet<string> = new Set(),
): {
  entries: QueueEntry[]
  problems: string[]
  // Per project, each open step that waits, with what it waits for.
  stepWaits: Record<string, Record<string, string>>
  // Per project, the open steps whose wait is not certain (see `unread`).
  unsureSteps: Record<string, string[]>
} => {
  const checked = checkedWaits(plan)
  const { edges } = checked
  const problems = [...checked.problems, ...checkedVerify(plan)]
  const merged = new Set<string>()
  for (const project of plan.projects) {
    for (const step of classified[project.repo] ?? []) {
      if (step.state === 'done') merged.add(keyOf(project.repo, step.name))
    }
  }
  // What each step still waits for: its waits whose step is not merged yet.
  const unmet = new Map<string, WaitsFor[]>()
  for (const edge of edges) {
    if (merged.has(keyOf(edge.to.repo, edge.to.step))) continue

    const from = keyOf(edge.repo, edge.name)
    unmet.set(from, [...(unmet.get(from) ?? []), edge.to])
  }

  // What one step is said to wait for: a wait that is certain blocks it,
  // whatever the others turn out to be.
  const isCertain = (wait: WaitsFor): boolean => !unread.has(wait.repo)
  const waitOf = (repo: string, name: string): WaitsFor | undefined => {
    const waits = unmet.get(keyOf(repo, name)) ?? []

    return waits.find(isCertain) ?? waits[0]
  }

  const entries = plan.projects.map((project, index) => {
    const checks = new Set(project.steps.filter(step => step.verify === true).map(step => step.name))
    const steps = classified[project.repo] ?? []
    const open = steps.filter(step => step.state !== 'done' && !checks.has(step.name))
    // Verified needs a final check to have been planned: a plan without one
    // is only ever complete, as before.
    const isVerified = checks.size > 0 && steps.length > 0 && steps.every(step => step.state === 'done')
    const waiting = open.filter(step => unmet.has(keyOf(project.repo, step.name)))
    const workable = open.length - waiting.length
    // And a project's: one that is not certain first, because then nobody
    // can say that all of its steps are blocked.
    const waits = waiting.flatMap(step => waitOf(project.repo, step.name) ?? [])
    // Steps go in order, so while the next open step waits for certain, the
    // later ones wait too, whatever else is said of them.
    const next = open[0]
    const nextWait =
      next === undefined || withPr.has(project.repo)
        ? undefined
        : (unmet.get(keyOf(project.repo, next.name)) ?? []).find(isCertain)
    const first = nextWait ?? waits.find(wait => !isCertain(wait)) ?? waits[0]
    const priority = priorities[project.repo] ?? 'auto'
    const group: QueueGroup =
      open.length === 0
        ? 'finished'
        : priority !== 'auto'
          ? priority
          : workable === 0 || nextWait !== undefined
            ? 'waiting'
            : 'auto'

    return {
      index,
      entry: {
        repo: project.repo,
        priority,
        group,
        left: open.length,
        workable,
        waitsOn: first ? `${first.repo}: ${first.step}` : null,
        ...(first !== undefined && !isCertain(first) ? { isWaitUnsure: true as const } : {}),
        ...(nextWait !== undefined && workable > 0 ? { isNextWaiting: true as const } : {}),
        ...(isVerified ? { isVerified: true as const } : {}),
      },
    }
  })

  const stepWaits: Record<string, Record<string, string>> = {}
  const unsureSteps: Record<string, string[]> = {}
  for (const project of plan.projects) {
    for (const step of classified[project.repo] ?? []) {
      const first = step.state === 'done' ? undefined : waitOf(project.repo, step.name)
      if (first === undefined) continue

      stepWaits[project.repo] = {
        ...stepWaits[project.repo],
        [step.name]: `${first.repo}: ${first.step}`,
      }
      if (!isCertain(first)) unsureSteps[project.repo] = [...(unsureSteps[project.repo] ?? []), step.name]
    }
  }

  return {
    stepWaits,
    unsureSteps,
    entries: entries
      .sort(
        (a, b) =>
          GROUP_ORDER.indexOf(a.entry.group) - GROUP_ORDER.indexOf(b.entry.group) ||
          (a.entry.group === 'auto' ? a.entry.workable - b.entry.workable : 0) ||
          a.index - b.index,
      )
      .map(one => one.entry),
    problems,
  }
}
