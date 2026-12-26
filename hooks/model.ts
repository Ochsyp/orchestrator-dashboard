// Turns everything the dashboard knows into one value the page draws.
// No timers, no files, no network here: inputs in, a board out.

import type {
  Activity,
  AlertState,
  Changelog,
  CheckStart,
  Checklist,
  ListEnd,
  Buckets,
  Dashboard,
  Decision,
  Draft,
  DraftStart,
  FeatureRequest,
  Holds,
  Idea,
  Note,
  OpenPr,
  Override,
  Pc,
  PcReading,
  Plan,
  Pr,
  PrFacts,
  PrWait,
  Priority,
  ProjectFiles,
  Proposal,
  Pull,
  ReadyReport,
  RepoData,
  RestartRequest,
  Row,
  SessionsReport,
  Slots,
  Status,
} from '../types'
import { badgeOf } from './badge'
import { queueOf } from './order'
import {
  ciState,
  classify,
  derivedStatus,
  isSilent,
  latestReleaseOf,
  sinceItems,
  unmatched,
} from './plan'
import { isNews, planDetail, planExtras } from './files'
import {
  areChecksRunning,
  entryFor,
  isDependabot,
  isOnlyUnchecked,
  prKey,
  readyOf,
  saysReadyToMerge,
  WAITS_FOR,
} from './ready'
import { SESSIONS_STALE_MS, sessionsOf } from './sessions'
import { slotsOf } from './slots'
import { addTokens, entryStats, phaseStats, totalsOf, weekLine, weekNumbers, weekTile, weeksOf } from './stats'
import { isUsersTurn } from './steps'
import { isObject } from './util'

export type { Dashboard, Note, Override, Row } from '../types'

// A status the orchestrator reported is trusted this long. After that the
// row falls back to what GitHub shows, so a stale line cannot linger: above
// all a "working" that was never taken back, which would hold a slot. A
// wait ("blocked") is the one exception: it does not end because time
// passes, only when a newer report, a finished step or a clear replaces it
// (see `freshOf`, and `applyReport` in report.ts).
export const STATUS_MAX_AGE_MS = 6 * 60 * 60 * 1000
export const SINCE_WINDOW_MS = 24 * 60 * 60 * 1000

const MISSING: RepoData = {
  error: true,
  neverRead: true,
  prs: [],
  branches: [],
  worktrees: [],
  releases: [],
  visibility: 'UNKNOWN',
  mergeMethod: 'MERGE',
}

// How a drafted release is named where the ones published from here are held.
export const draftKey = (repo: string, tag: string): string => `${repo}@${tag}`

// The one drafted release of a repo that the card shows: the newest that was
// not just published from here (GitHub can list it as a draft for a moment
// longer). It may be what GitHub said some reads ago.
const lastDraft = (repo: string, data: RepoData, published: string[]): Draft | null =>
  (data.drafts ?? []).find(one => !published.includes(draftKey(repo, one.tagName))) ?? null

// The same for everything that acts on it, above all Publish: none while
// the last read failed, because the last known state may no longer be true.
export const shownDraft = (repo: string, data: RepoData, published: string[]): Draft | null =>
  data.error ? null : lastDraft(repo, data, published)

// The draft with whether its failed checks started, when that was asked
// about the very commit its tag points at; as it is otherwise.
export const withDraftStart = (
  repo: string,
  draft: Draft,
  held: Record<string, DraftStart> | undefined,
): Draft => {
  const start = held?.[draftKey(repo, draft.tagName)]

  return start !== undefined && draft.oid !== undefined && start.tag === draft.tagName && start.headOid === draft.oid
    ? { ...draft, hasStarted: start.hasStarted }
    : draft
}

// Every open pull request of a repo that the card shows: not a draft, not
// from someone else's fork, and not just merged from here (GitHub can report
// it as open for a minute longer). The project's own come first,
// Dependabot's last: a version bump must not stand in front of the work that
// waits for the user. It may be what GitHub said some reads ago.
const lastPrs = (repo: string, data: RepoData, mergedPrs: string[]): Pr[] => {
  const open = data.prs.filter(
    one =>
      one.state === 'OPEN' &&
      !one.isDraft &&
      !one.isCrossRepository &&
      !mergedPrs.includes(`${repo}#${one.number}`),
  )

  return [
    ...open.filter(one => !isDependabot(one.author)),
    ...open.filter(one => isDependabot(one.author)),
  ]
}

// The same for everything that acts on them (Merge, alerts, wake-ups, the
// looks into them, a reported result): none while the last read failed.
export const openPrs = (repo: string, data: RepoData, mergedPrs: string[]): Pr[] =>
  data.error ? [] : lastPrs(repo, data, mergedPrs)

const openPrOf = (found: Pr, data: RepoData): OpenPr => ({
  number: found.number,
  title: found.title,
  author: found.author,
  branch: found.headRefName,
  ci: ciState(found),
  isGreen: found.checks === 'SUCCESS',
  hasConflicts: found.mergeable === false,
  method: data.mergeMethod,
  headOid: found.headOid,
})

const isTexts = (value: unknown): boolean =>
  value === undefined ||
  typeof value === 'string' ||
  (Array.isArray(value) && value.every(one => typeof one === 'string'))

const isWait = (value: unknown): boolean =>
  isObject(value) && typeof value.repo === 'string' && typeof value.step === 'string'

// Only the shape is checked here. Whether the named project and step exist
// is the order's business (order.ts), which reports it instead of refusing
// the whole plan.
const isWaits = (value: unknown): boolean =>
  value === undefined || isWait(value) || (Array.isArray(value) && value.every(isWait))

// Checked down to each step, because the rules read these fields without
// looking: one malformed step would otherwise stop the whole board.
const isStep = (value: unknown): boolean =>
  isObject(value) &&
  typeof value.name === 'string' &&
  isTexts(value.branch) &&
  isTexts(value.contains) &&
  (value.done === undefined || typeof value.done === 'boolean') &&
  (value.verify === undefined || typeof value.verify === 'boolean') &&
  isWaits(value.waitsFor)

export const parsePlan = (text: string): Plan | { error: string } => {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { error: 'plan.json is not valid JSON' }
  }
  // Owner and repo names end up in a gh command, so they must be plain names:
  // no slash (gh would read HOST/OWNER/REPO), no leading dash, no spaces.
  const isName = (name: unknown): boolean =>
    typeof name === 'string' && /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/.test(name)
  const isPlan =
    isObject(value) &&
    isName(value.owner) &&
    typeof value.owner === 'string' &&
    typeof value.clones === 'string' &&
    Array.isArray(value.projects) &&
    value.projects.every(
      project =>
        isObject(project) &&
        isName(project.repo) &&
        Array.isArray(project.steps) &&
        project.steps.every(isStep),
    )

  return isPlan
    ? (value as Plan)
    : {
        error:
          'plan.json needs an owner, a clones folder and projects whose steps each have a name',
      }
}

export const buildDashboard = (input: {
  plan: Plan
  repos: Record<string, RepoData>
  overrides: Record<string, Override>
  notes: Note[]
  activity: Record<string, Activity[]>
  decisions: Decision[]
  mergeErrors: Record<string, string>
  mergedPrs: string[]
  pc: Pc | null
  pcAt: number | null
  githubAt: number | null
  usage: { name: string; percent: number }[]
  now: number
  // Each field below may be left out, and then counts as empty. The one
  // real call (register.tsx) passes them all; the tests leave out what they
  // do not check.
  checklists?: Checklist[]
  listEnds?: ListEnd[]
  running?: string[]
  restart?: RestartRequest | null
  holds?: Holds
  priorities?: Record<string, Priority>
  ready?: Record<string, ReadyReport>
  changelogs?: Record<string, Changelog>
  // Per pull request whose checks read failed, as "repo#number": whether
  // any of their jobs ran a step.
  starts?: Record<string, CheckStart>
  pcHistory?: PcReading[]
  // Each project's files, and when the user last opened each project's
  // window.
  projectFiles?: Record<string, ProjectFiles>
  seen?: Record<string, number>
  // Feature requests and projects the user asked for.
  requests?: FeatureRequest[]
  proposals?: Proposal[]
  // The ideas the sessions offered and the proposals for the setup.
  ideas?: Idea[]
  // When each pull request first read ready and how often it was reviewed,
  // as "repo#number".
  prFacts?: Record<string, PrFacts>
  // For the week's tokens: those of the orchestrator's own sessions, which
  // belong to no project, and the PC's distance from UTC in minutes (as
  // Date#getTimezoneOffset gives it), for where a week starts.
  ownUsage?: Buckets
  tzOffset?: number
  // Drafted releases published from here, as `draftKey` names them, and why
  // the last Publish click on a project did nothing, by repo.
  publishedDrafts?: string[]
  publishErrors?: Record<string, string>
  // The app's sessions as the orchestrator last handed them in.
  sessions?: SessionsReport | null
  // How the last alert went; null when none has gone out yet.
  alert?: AlertState | null
  // When the last test alert click was taken; null when none was.
  testAlertAt?: number | null
  // What open pull requests wait for, by "repo#number".
  waits?: Record<string, PrWait>
  // Whether the failed checks of a drafted release's commit started, by
  // `draftKey`.
  draftStarts?: Record<string, DraftStart>
}): Dashboard => {
  const since: { at: string; text: string }[] = []
  const drift: string[] = []
  const failed: string[] = []
  const warnings: string[] = []

  const classified = Object.fromEntries(
    input.plan.projects.map(project => [
      project.repo,
      classify(project.steps, input.repos[project.repo] ?? MISSING),
    ]),
  )
  const unreadRepos = new Set(
    input.plan.projects
      .map(project => project.repo)
      .filter(repo => (input.repos[repo] ?? MISSING).neverRead === true),
  )
  // A version bump by Dependabot is no step of the plan: it decides nothing
  // about what the project waits for.
  const withPr = new Set(
    input.plan.projects
      .map(project => project.repo)
      .filter(repo =>
        lastPrs(repo, input.repos[repo] ?? MISSING, input.mergedPrs).some(one => !isDependabot(one.author)),
      ),
  )
  const queue = queueOf(input.plan, classified, input.priorities ?? {}, unreadRepos, withPr)
  // A wait for a step of a project that was never read is not certain
  // (isWaitUnsure, from the order): whether that step is merged is not known.
  // The waiting project keeps its careful place in the order, but nothing
  // calls it blocked, and the wait says what it is.
  const placeOf = new Map(queue.entries.map((entry, index) => [entry.repo, { entry, index }]))
  // A status the orchestrator reported and that still holds: a wait for a
  // date, a decision or another project's release holds until a newer
  // report replaces it; every other state only while it is fresh. What
  // matters more (the user's turn, a hold, a session at work) still shows
  // first on the badge.
  const freshOf = (repo: string): Override | null => {
    const override = input.overrides[repo]
    if (override === undefined) return null

    return override.state === 'blocked' || input.now - override.at <= STATUS_MAX_AGE_MS
      ? override
      : null
  }
  // What the badges go by, beside the pull requests: the projects with an
  // open question or open hand work, and the app's sessions as last handed
  // in. A list taken back from before a start of the dashboard, or an old
  // one, is not believed when it calls a session running (see badge.ts).
  const asked = new Set(input.decisions.filter(one => one.answer === null).map(one => one.project))
  // Only a list that can be worked is the user's turn; one that waits for
  // another list is a wait, like a step that waits for another project.
  const openLists = (input.checklists ?? []).filter(list => list.closedAt === null)
  // Nor is one whose step the orchestrator runs now, or a session fixes.
  const withSteps = new Set(
    openLists.filter(list => isUsersTurn(list, input.running ?? [])).map(list => list.project),
  )
  const withWaitingSteps = new Set(openLists.filter(list => list.after !== undefined).map(list => list.project))
  const listed = input.sessions ?? null
  const isListFresh =
    listed !== null && listed.wasRestored !== true && input.now - listed.at <= SESSIONS_STALE_MS

  const unordered = input.plan.projects.map((project): Row => {
    const data = input.repos[project.repo] ?? MISSING
    // Nothing is known about its steps, so none are shown and none counted.
    const isUnread = data.neverRead === true
    const isMissing = isSilent(data)
    const waits = queue.stepWaits[project.repo] ?? {}
    const unsure = queue.unsureSteps[project.repo] ?? []
    const files = input.projectFiles?.[project.repo]
    // What the project's own plan text says about each step, by its name.
    const planText = files?.plan
    const buckets = files?.usage ?? []
    const took = phaseStats({
      repo: project.repo,
      steps: classified[project.repo] ?? [],
      prs: data.prs,
      buckets,
      facts: input.prFacts ?? {},
      decisions: input.decisions,
      now: input.now,
    })
    const steps = (isUnread ? [] : (classified[project.repo] ?? [])).map((step, index) => {
      const waitsFor = waits[step.name]
      const detail = planText === undefined ? null : planDetail(planText, step.name)
      const stats = took[index] ?? null

      return {
        ...step,
        ...(waitsFor === undefined ? {} : { waits: waitsFor }),
        ...(waitsFor !== undefined && unsure.includes(step.name) ? { isWaitUnsure: true as const } : {}),
        ...(detail === null ? {} : { detail }),
        ...(stats === null ? {} : { stats }),
      }
    })
    const history = files?.lines ?? []
    const weekly = weekNumbers({
      repo: project.repo,
      history,
      buckets,
      prs: data.prs,
      facts: input.prFacts ?? {},
      decisions: input.decisions,
      now: input.now,
      offsetMinutes: input.tzOffset ?? 0,
    })
    // Unknown until the user has opened the project once: then nothing
    // counts as unread, instead of the whole history.
    const seenAt = input.seen?.[project.repo] ?? null
    const reported = freshOf(project.repo)
    const place = placeOf.get(project.repo)?.entry
    // Every open pull request with what is held about it. Results and
    // lookups are kept per pull request; a store from before that holds
    // them per project.
    // The card keeps what GitHub last said through reads that failed; what
    // acts on GitHub asks openPrs and shownDraft, which do not.
    const open = lastPrs(project.repo, data, input.mergedPrs)
    const shownOne = lastDraft(project.repo, data, input.publishedDrafts ?? [])
    const draft = shownOne === null ? null : withDraftStart(project.repo, shownOne, input.draftStarts)
    const publishError = input.publishErrors?.[project.repo]
    // The release the card names, and when it was published.
    const latest = latestReleaseOf(data.releases)
    const pulls: Pull[] = open.map(one => {
      const said = entryFor(input.ready, project.repo, one.number)
      const looked = entryFor(input.changelogs, project.repo, one.number)
      // What was looked up or reported for another commit says nothing
      // about the one the page shows.
      const isAt = (held: { pr: number; headOid: string } | undefined): boolean =>
        held !== undefined && held.pr === one.number && held.headOid === one.headOid

      return {
        pr: openPrOf(one, data),
        ready: readyOf(
          one,
          said,
          looked,
          input.starts?.[prKey(project.repo, one.number)],
          input.waits?.[prKey(project.repo, one.number)],
        ),
        look: isAt(looked) ? (looked?.look ?? null) : null,
        findings: isAt(said) ? (said?.findings ?? []) : [],
        mergeError: input.mergeErrors[prKey(project.repo, one.number)] ?? null,
      }
    })
    const shown = open[0] ?? null
    const ready = pulls[0]?.ready ?? null
    // A report that says "ready to merge" holds only while a pull request
    // can be merged with one click. After a new commit, a conflict or checks
    // that turned red it describes a state that is gone, and the card goes
    // by what GitHub shows instead of repeating it for hours. While GitHub
    // does not answer no click merges either.
    const override =
      reported !== null &&
      saysReadyToMerge(reported.text) &&
      (isMissing || !pulls.some(one => one.ready.isReady && !one.pr.hasConflicts))
        ? null
        : reported
    // A merge that failed for a pull request which is no longer open has no
    // block of its own to show in: it stays on the row.
    // It carries its number, so it is not read as the first one's.
    const stray = Object.entries(input.mergeErrors).find(
      ([key]) =>
        key.startsWith(`${project.repo}#`) && !open.some(one => prKey(project.repo, one.number) === key),
    )
    const strayError =
      stray === undefined ? undefined : `#${stray[0].slice(project.repo.length + 1)}: ${stray[1]}`
    // Another pull request that could be merged now, when the first cannot.
    const otherReady = pulls.slice(1).find(one => one.ready.isReady && !one.pr.hasConflicts)
    // GitHub alone says "your turn" as soon as a pull request is open. While
    // its ready check still misses a part it is the project's work, not the
    // user's: the card says what is missing instead.
    // A part that failed, or a conflict, needs a fix by the project; a part
    // that is only missing is still on its way.
    const fromGithub = derivedStatus(steps, data)
    // What a pull request waits for is said in the orchestrator's words, first.
    const namesOf = (state: 'missing' | 'failed'): string[] => {
      const parts = (ready?.parts ?? []).filter(part => part.state === state)

      return [
        ...parts.filter(part => part.name === WAITS_FOR).map(part => `waits for ${part.text}`),
        ...parts.filter(part => part.name !== WAITS_FOR).map(part => part.name.toLowerCase()),
      ]
    }
    const broken = [...namesOf('failed'), ...(shown?.mergeable === false ? ['conflicts'] : [])]
    // Checks GitHub never started are not on their way, and nobody can
    // bring them: they are named apart from what the project still owes.
    const isNotStarted = ready?.isNotStarted === true
    const missing = namesOf('missing').filter(name => !(isNotStarted && name === 'checks'))
    const unchecked = isNotStarted ? ' (GitHub started no checks)' : ''
    const byFirst: Status =
      fromGithub.state !== 'you' || shown === null
        ? fromGithub
        : broken.length > 0
          ? { state: 'error', text: `#${shown.number} needs a fix: ${broken.join(', ')}${unchecked}` }
          : missing.length > 0
            ? {
                state: 'working',
                text: `#${shown.number} is not ready yet: ${missing.join(', ')}${unchecked}`,
              }
            : isOnlyUnchecked(ready)
              ? {
                  state: 'you',
                  text: `#${shown.number}: all done except GitHub's checks, which never started`,
                }
              : fromGithub
    // The first one is not the user's turn, but another one is ready: then
    // it is their turn after all. What the first one needs fixed is still
    // said, so the turn does not hide an error.
    const known: Status =
      byFirst.state !== 'you' && otherReady !== undefined
        ? {
            state: 'you',
            text: `#${otherReady.pr.number} is ready to merge${byFirst.state === 'error' ? ` · ${byFirst.text}` : ''}`,
          }
        : byFirst
    // After some missed reads the card says so. It is nobody's problem to
    // solve, so it is no error, and the badge goes on by what was last known.
    // A fix a pull request needs is still said, so the badge is explained.
    const derived: Status = isMissing
      ? { state: 'idle', text: `GitHub did not answer${known.state === 'error' ? ` · ${known.text}` : ''}` }
      : known

    // The badge is worked out from facts, whatever the status was called.
    const status: Status = override ? { state: override.state, text: override.text } : derived
    const badge = badgeOf({
      isYours:
        asked.has(project.repo) ||
        withSteps.has(project.repo) ||
        pulls.some(one => !one.pr.hasConflicts && (one.ready.isReady || isOnlyUnchecked(one.ready))) ||
        draft?.checks === 'SUCCESS' ||
        override?.state === 'you',
      isHeld: (input.holds?.all ?? null) !== null || input.holds?.projects[project.repo] !== undefined,
      report:
        override === null
          ? null
          : { state: override.state, at: override.at, isWaiting: override.isWaiting === true },
      session:
        listed === null
          ? null
          : {
              isRunning: sessionsOf(listed, project.repo)[0]?.state === 'running',
              at: listed.at,
              isFresh: isListFresh,
            },
      hasProblem: (override ?? known).state === 'error',
      isUnread,
      // A project put on hold on its card is held, whatever it waits for.
      isBlocked:
        !isUnread &&
        place !== undefined &&
        (place.workable === 0 || place.isNextWaiting === true) &&
        place.waitsOn !== null &&
        place.isWaitUnsure !== true &&
        place.group !== 'hold',
      isPrWaiting: pulls.some(one => one.ready.parts.some(part => part.name === WAITS_FOR)),
      areStepsWaiting: withWaitingSteps.has(project.repo),
      // A pull request left open still asks for something, plan or not.
      isFinished: place?.group === 'finished' && pulls.length === 0,
      isVerified: place?.isVerified === true,
      areChecksRunning: open.some(one =>
        areChecksRunning(one, input.starts?.[prKey(project.repo, one.number)]),
      ),
    })

    if (data.error) failed.push(project.repo)
    if (data.older !== undefined) {
      warnings.push(
        data.older === 'failed'
          ? `${project.repo}: GitHub did not answer for the older pull requests, so a step merged long ago may show as planned. It is asked again every minute.`
          : `${project.repo}: the older pull requests are still being read; until then a step merged long ago may show as planned.`,
      )
    }
    since.push(...sinceItems(project.repo, data, input.now - SINCE_WINDOW_MS))
    drift.push(...unmatched(project.steps, data).map(name => `${project.repo}: ${name}`))

    return {
      repo: project.repo,
      visibility: data.visibility,
      release: latest?.tagName ?? null,
      releaseAt: latest?.publishedAt ?? null,
      // The drafted release the card shows, with its Publish button (which
      // is refused while the last read failed); a row without one has no
      // such field at all.
      ...(draft === null ? {} : { draft }),
      ...(publishError === undefined ? {} : { publishError }),
      note: project.note ?? null,
      steps,
      merged: steps.filter(step => step.state === 'done').length,
      total: steps.length,
      ...(data.missed === undefined ? {} : { missed: data.missed }),
      ...(isUnread ? { neverRead: true as const } : {}),
      status,
      badge,
      statusAt: override ? override.at : null,
      ...(override?.state === 'working' && override.isWaiting === true ? { isWaiting: true as const } : {}),
      activity: input.activity[project.repo] ?? [],
      pr: pulls[0]?.pr ?? null,
      pulls,
      mergeError: pulls[0]?.mergeError ?? strayError ?? null,
      priority: place?.priority ?? 'auto',
      // Of a project that was never read only what the user set is known.
      group: (isUnread ? place?.priority : place?.group) ?? 'auto',
      left: isUnread ? 0 : (place?.left ?? 0),
      workable: isUnread ? 0 : (place?.workable ?? 0),
      waitsOn: isUnread ? null : (place?.waitsOn ?? null),
      ...(!isUnread && place?.isWaitUnsure === true ? { isWaitUnsure: true as const } : {}),
      ...(!isUnread && place?.isNextWaiting === true ? { isNextWaiting: true as const } : {}),
      ...(!isUnread && place?.isVerified === true ? { isVerified: true as const } : {}),
      ready,
      look: pulls[0]?.look ?? null,
      findings: pulls[0]?.findings ?? [],
      summary: files?.summary ?? null,
      planIntro: planText?.intro ?? null,
      planExtras:
        planText === undefined
          ? []
          : planExtras(
              planText,
              project.steps.map(step => step.name),
            ),
      history,
      historyStats: entryStats(history, buckets).map(one => [
        ...(one.took === null ? [] : [`took ${one.took}`]),
        ...(one.tokens === null ? [] : [one.tokens]),
      ]),
      totals: totalsOf(buckets, input.now),
      week: weekLine(weeksOf(buckets, input.now, input.tzOffset ?? 0)),
      // A week that holds nothing gives no such field.
      ...(weekly === null ? {} : { weekNumbers: weekly }),
      hasOlder: files?.hasOlder ?? false,
      unread:
        seenAt === null ? 0 : history.filter(line => isNews(line) && line.at > seenAt).length,
      seenAt,
    }
  })
  drift.push(...queue.problems)

  const rows = [...unordered].sort(
    (a, b) => (placeOf.get(a.repo)?.index ?? 0) - (placeOf.get(b.repo)?.index ?? 0),
  )
  // Only what the orchestrator reported counts as a working session. A row
  // that merely looks active on GitHub may have nobody working on it.
  const working = input.plan.projects.filter(
    project => freshOf(project.repo)?.state === 'working',
  ).length

  return {
    rows,
    slots: slotsOf(input.pcHistory ?? [], working, input.now),
    merged: rows.reduce((sum, row) => sum + row.merged, 0),
    total: rows.reduce((sum, row) => sum + row.total, 0),
    waiting: rows.filter(row => row.status.state === 'you').map(row => row.repo),
    since: since
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .map(item => item.text),
    notes: input.notes,
    decisions: input.decisions,
    drift,
    failed,
    warnings,
    pc: input.pc,
    pcAt: input.pcAt,
    githubAt: input.githubAt,
    usage: input.usage,
    // Every project's week and the orchestrator's own, in one sum.
    week: weekTile(
      [...input.plan.projects.map(project => input.projectFiles?.[project.repo]?.usage ?? []), input.ownUsage ?? []]
        .map(buckets => weeksOf(buckets, input.now, input.tzOffset ?? 0))
        .reduce((sum, one) => ({ now: addTokens(sum.now, one.now), last: addTokens(sum.last, one.last) })),
    ),
    error: null,
    // Only lists of projects the plan still has, and only while they are open.
    checklists: (input.checklists ?? []).filter(
      list => list.closedAt === null && rows.some(row => row.repo === list.project),
    ),
    listEnds: input.listEnds ?? [],
    running: input.running ?? [],
    restart: input.restart ?? null,
    ...(input.holds === undefined ? {} : { holds: input.holds }),
    ...(input.sessions === undefined || input.sessions === null ? {} : { sessions: input.sessions }),
    ...(input.alert === undefined ? {} : { alert: input.alert }),
    ...(input.testAlertAt === undefined ? {} : { testAlertAt: input.testAlertAt }),
    // A request of a project that left the plan has no window to show in.
    requests: (input.requests ?? []).filter(one => rows.some(row => row.repo === one.project)),
    // A proposal whose project is in the plan by now has become that project.
    proposals: (input.proposals ?? []).filter(one => !rows.some(row => row.repo === one.name)),
    // Only what is still offered, and only where it can be shown: in the
    // window of a project the plan has, or under the setup.
    ideas: (input.ideas ?? []).filter(
      one => one.state === 'open' && (one.project === '*' || rows.some(row => row.repo === one.project)),
    ),
  }
}

// When GitHub fails for a repo, keep what it last told us, mark the repo as
// failed and count the misses: the card stays as it was, and after some of
// them says that GitHub did not answer. One that was never read stays marked
// as that. Local branches are added here because they come from git, not gh.
export const mergeRepos = (
  previous: Record<string, RepoData>,
  fresh: Record<string, RepoData>,
  worktrees: Record<string, string[]>,
): Record<string, RepoData> =>
  Object.fromEntries(
    Object.entries(fresh).map(([repo, data]) => {
      const last = previous[repo]
      const base: RepoData = !data.error
        ? data
        : last
          ? { ...last, error: true, missed: (last.missed ?? 0) + 1 }
          : { ...data, missed: 1, neverRead: true }

      return [repo, { ...base, worktrees: worktrees[repo] ?? base.worktrees }]
    }),
  )

const NO_SLOTS: Slots = slotsOf([], 0, 0)

// When the plan cannot be read, keep showing the last good board with the
// error on top. An empty pane would hide everything over one bad edit.
export const keepLast = (previous: Dashboard | null, error: string): Dashboard =>
  previous
    ? { ...previous, error }
    : {
        rows: [],
        merged: 0,
        total: 0,
        waiting: [],
        since: [],
        notes: [],
        decisions: [],
        drift: [],
        failed: [],
        warnings: [],
        pc: null,
        pcAt: null,
        githubAt: null,
        usage: [],
        slots: NO_SLOTS,
        error,
      }
