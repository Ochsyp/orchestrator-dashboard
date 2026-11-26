// Hold, as the user sets it on the page: one project, or every session at
// once. A hold also stops a working session, which only the orchestrator can
// do, so each change says what the orchestrator is told, if anything. Pure
// rules: the holds and the change in, the holds and the message lines out.

import type { Holds, Priority } from '../types'

export const NO_HOLDS: Holds = { all: null, projects: {} }

const SAVE =
  'save as for a restart (commit and push what is whole, never on main; write down where it is; stop its background work)'

const without = (projects: Holds['projects'], repo: string): Holds['projects'] =>
  Object.fromEntries(Object.entries(projects).filter(([name]) => name !== repo))

// A project's priority was set. `lines` is null when the orchestrator need
// not hear of it: nothing was working, or every session is held anyway.
export const holdProject = (
  holds: Holds,
  repo: string,
  value: Priority,
  isWorking: boolean,
  now: number,
): { holds: Holds; lines: string[] | null } => {
  const held = holds.projects[repo]
  if (value === 'hold') {
    if (held !== undefined) return { holds, lines: null }

    // Under "Hold all" every session was stopped already, this one too, so a
    // hold set then counts as one that stopped a session: its release is told.
    const wasWorking = isWorking || holds.all !== null

    return {
      holds: { ...holds, projects: { ...holds.projects, [repo]: { at: now, wasWorking } } },
      lines:
        isWorking && holds.all === null
          ? [
              `Dashboard: the user put ${repo} on hold on the dashboard page.`,
              `Its session is working. Have it ${SAVE}, then report the project as idle. Start or resume nothing for it until the user takes the hold off.`,
            ]
          : null,
    }
  }
  if (held === undefined) return { holds, lines: null }

  return {
    holds: { ...holds, projects: without(holds.projects, repo) },
    lines:
      held.wasWorking && holds.all === null
        ? [
            `Dashboard: the user took the hold off ${repo}.`,
            'Its session was stopped for the hold. It may go on when the queue gives it a slot.',
          ]
        : null,
  }
}

// "Hold all" or "Let sessions run". Null when that is what already holds.
// `working` are the projects reported as working, `onHold` those that stay
// on hold by their own card.
export const holdAll = (
  holds: Holds,
  isOn: boolean,
  working: string[],
  onHold: string[],
  now: number,
): { holds: Holds; lines: string[] } | null => {
  if (isOn === (holds.all !== null)) return null

  if (isOn) {
    return {
      holds: { ...holds, all: now },
      lines: [
        'Dashboard: the user holds ALL sessions ("Hold all" on the dashboard page).',
        `Working now: ${working.join(', ') || 'none'}.`,
        `Have each working session ${SAVE}, then report each project as idle. Start or resume no session, also not after a restart of the app, until the user lets sessions run.`,
      ],
    }
  }

  return {
    holds: { ...holds, all: null },
    lines: [
      'Dashboard: the user lets sessions run again ("Let sessions run" on the dashboard page).',
      onHold.length === 0
        ? 'Resume by the queue.'
        : `Resume by the queue. Still on hold, start or resume nothing for: ${onHold.join(', ')}.`,
    ],
  }
}

// The holds without the projects the plan no longer has. A project that
// comes back later starts without a hold, so setting one tells the session
// again. The same value comes back when nothing was dropped.
export const keepHolds = (holds: Holds, repos: string[]): Holds => {
  const kept = Object.entries(holds.projects).filter(([repo]) => repos.includes(repo))

  return kept.length === Object.keys(holds.projects).length
    ? holds
    : { ...holds, projects: Object.fromEntries(kept) }
}

// The last line of the message after a restart of the app: whom to resume.
export const restartedLine = (holds: Holds, onHold: string[]): string =>
  holds.all !== null
    ? 'The user holds ALL sessions: resume none. Call the restart tool with done.'
    : onHold.length === 0
      ? 'Resume the sessions by the queue, then call the restart tool with done.'
      : `Resume the sessions by the queue, but none for a project on hold (${onHold.join(', ')}), then call the restart tool with done.`

// What the store holds, checked. A project keeps its time only while its
// card still says Hold.
export const restoreHolds = (stored: unknown, priorities: Record<string, Priority>): Holds => {
  if (typeof stored !== 'object' || stored === null) return NO_HOLDS

  const { all, projects } = stored as { all?: unknown; projects?: unknown }
  const entries =
    typeof projects === 'object' && projects !== null && !Array.isArray(projects)
      ? Object.entries(projects as Record<string, unknown>)
      : []

  return {
    all: typeof all === 'number' ? all : null,
    projects: Object.fromEntries(
      entries.flatMap(([repo, value]) => {
        const one = value as { at?: unknown; wasWorking?: unknown } | null
        const isGood =
          priorities[repo] === 'hold' &&
          typeof one === 'object' &&
          one !== null &&
          typeof one.at === 'number'

        return isGood ? [[repo, { at: one.at as number, wasWorking: one.wasWorking === true }]] : []
      }),
    ),
  }
}
