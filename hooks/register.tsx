import type { EngineInterface, Register, ToolCallResult } from 'claude-code'

import type {
  Activity,
  AlertState,
  Buckets,
  Changelog,
  CheckStart,
  Checklist,
  ListEnd,
  Dashboard,
  Decision,
  DraftStart,
  FeatureRequest,
  HistoryKind,
  HistoryLine,
  Idea,
  Holds,
  Note,
  Override,
  Pc,
  PcReading,
  Plan,
  PrFacts,
  PrWait,
  Priority,
  ProjectFiles,
  Proposal,
  ReadyReport,
  RepoData,
  RestartRequest,
  SentMessage,
  SessionsReport,
} from '../types'
import { mayTestAlert, mergeCheck, parseAction, publishCheck, unknownReleases } from './actions'
import {
  addUntold,
  againText,
  dropUntold,
  enteredBefore,
  handOver,
  restoreUntold,
  sentAgain,
} from './hand'
import type { Untold } from './hand'
import { addAnswer, answersName, firstAnswers } from './answers'
import { NO_HOLDS, holdAll, holdProject, keepHolds, restartedLine, restoreHolds } from './hold'
import { answerDecision, openDecision, withdrawDecision } from './decide'
import type { DecideInput } from './decide'
import {
  fetchAll,
  lookArgv,
  mergeArgv,
  parseChangelog,
  parseLook,
  parseStart,
  parseTouchesWorkflows,
  publishArgv,
  startArgv,
  worktreeBranches,
} from './github'
import type { Run } from './github'
import {
  STATUS_MAX_AGE_MS,
  buildDashboard,
  draftKey,
  keepLast,
  mergeRepos,
  openPrs,
  parsePlan,
  shownDraft,
} from './model'
import { readOlder, restoreHistories } from './pulls'
import type { Histories } from './pulls'
import { entryFor, prKey, readyOf, saysReadyToMerge } from './ready'
import { restoreSessions, takeSessions } from './sessions'
import { OWN_DIR, addLine, historyName, historyNames, newestLines, parsePlanText, projectDir } from './files'
import { helperArgv, parseHelperLine, portFor, takeLines, usageArgv } from './pc'
import { noteReady, noteRound, parseUsage, restoreFacts } from './stats'
import { applyReport, keepOpenWaits, restoreWaits, statusText } from './report'
import type { ReportInput, Shown } from './report'
import {
  addIdeas,
  answerIdea,
  closeIdea,
  ideasText,
  requestTextOf,
  restoreIdeas,
  trimIdeas,
} from './ideas'
import { readBack } from './readback'
import {
  addMessage,
  addProposal,
  addRequest,
  closeProposal,
  openText,
  requestWords,
  restoreOutbox,
  restoreProposals,
  restoreRequests,
  setRequest,
  trimRequests,
  unmade,
} from './requests'
import { RESTART_LIST_MS, askRestart, markRestart, noteRestartWork, restartBand, restartFactsOf, restoreRestart, workingAtClick } from './restart'
import { keepRecent } from './slots'
import {
  START_TRIES,
  draftTryKey,
  failedDrafts,
  isStartDue,
  keepDraftStarts,
  keepDraftTries,
} from './starts'
import type { FailedDraft } from './starts'
import {
  activeIndex,
  advance,
  closeChecklist,
  endList,
  goList,
  markFixing,
  NEEDS_ANSWER,
  nextWords,
  openChecklist,
  pageStep,
  postAfter,
  postChain,
  restoreChecklists,
  restoreEnds,
  runCheck,
  runResult,
  savedFormOf,
  updateStep,
} from './steps'
import { isObject, serially } from './util'
import { KIND_LABELS, answerLine, fitBoard, queueText, resetWords, usageName } from './view'
import { checkWakes, keepWakes, silenceWakes } from './wake'

// Wiring only: who is switched on, the timer, the helper process, the tools,
// the command, and what a click on the page sets off. The rules live in the
// modules imported above; the page is server/page.html, served by
// server/helper.mjs.

const OFF_TEXT = 'Dashboard is off for this session.'
const NO_HOME_TEXT =
  'The dashboard cannot start: the system names no user folder (USERPROFILE and HOME are empty), so it cannot find .claude/orchestrator.'
// What a call or a command gets when its hook fails inside (it threw or ran
// out of time), in place of the app's own error. Part of the call may have
// been taken before it failed (a decision opened, a step recorded), so the
// session is told to look before it calls again rather than to repeat it.
const FAILED_CALL =
  'The dashboard could not finish this call. Part of it may have been taken: check the dashboard before you call again.'
const FAILED_COMMAND = 'The dashboard could not finish this command. Check /dashboard status before you run it again.'
const NO_DATA_TEXT = 'The dashboard has no data yet.'
const GITHUB_EVERY_MS = 60_000
const REFRESH_LOST_MS = 5 * 60_000
// Local branches change rarely and cost one git process per repo, so they
// are read on every fifth GitHub refresh only.
const WORKTREES_EVERY = 5
const MERGE_TIMEOUT_MS = 60_000
// How often the projects' tokens are counted, and how long one count may take.
const USAGE_EVERY_MS = 10 * 60_000
const USAGE_TIMEOUT_MS = 90_000
const CHANGELOG_TIMEOUT_MS = 30_000
const ALERTS_KEPT = 100
// How long after an alert about a project its card may turn to "your turn"
// without a second alert: the orchestrator sets the card right after it has
// posted the question or the steps.
const QUIET_AFTER_ALERT_MS = 5 * 60_000
const WAKES_KEPT = 200
// How many history lines a project's window shows, and how many more each
// click on "Show older" loads. The file itself is never cut.
const HISTORY_SHOWN = 30
const HISTORY_MORE = 200
// The most lines one window ever holds: the board travels to the page whole,
// and the helper refuses one that is too large.
const HISTORY_MAX = HISTORY_SHOWN + 5 * HISTORY_MORE
const TOO_LARGE_TEXT =
  'The board was too large for the page, so the older history lines are folded away again.'
// What the page says while a board leaves texts out to fit, by level.
const LEAN_TEXTS: readonly string[] = [
  'The board is too large for the page, so the texts of the pull requests and the finished lists of the chains are left out.',
  'The board is too large for the page, so the plan texts, the accounts of the steps, the texts of the pull requests and the finished lists of the chains are left out.',
]
const SUMMARY_MAX = 6000
const QUIET_TEXT = 'Wake-ups are off: the dashboard will not wake this session by itself.'
const WAKE_TEXT = 'Wake-ups are on.'
// The app sends no push while the user is at it. The user watches the page
// inside the app, so this is the usual case, and no fault.
const AT_APP = 'you were at the app'
// Why the app's push tool sent nothing, by its record's `disabledReason`.
const PUSH_REASONS: Record<string, string> = {
  user_present: AT_APP,
  config_off: 'push notifications are off in the app',
  no_transport: 'the app had no way to send it',
}

// Everything that carries the mod's name. The installed dashboard and the
// staging twin used while building differ only in their name, so they get
// their own command, tools and port and never answer for each other.
const named = ($: EngineInterface) => {
  const name = $.plugin.name
  const port = portFor(name)

  return {
    name,
    port,
    url: `http://127.0.0.1:${port}/`,
    reportTool: `mcp__${name}__report`,
    decideTool: `mcp__${name}__decide`,
    queueTool: `mcp__${name}__queue`,
    stepsTool: `mcp__${name}__steps`,
    restartTool: `mcp__${name}__restart`,
    sessionsTool: `mcp__${name}__sessions`,
    requestsTool: `mcp__${name}__requests`,
    ideasTool: `mcp__${name}__ideas`,
    usage: `Use /${name}, /${name} off, /${name} status, /${name} quiet or /${name} wake.`,
    toolOff: `The dashboard is off in this session. Type /${name} to switch it on.`,
    busy: `Dashboard: port ${port} is in use, so the page cannot be served. Is it on in another session?`,
  }
}

type Stoppable = { return: (value: never) => unknown }
// Why a click did nothing, and when. isTransient marks one that only the
// state of the GitHub data gave (see actions.ts): the next good read ends it.
type Refusal = { reason: string; at: number; isTransient?: true }
type Live = {
  isOn: boolean
  isRefreshing: boolean
  timer: { cancel: () => void } | null
  helperStream: Stoppable | null
  // False from the moment a helper ended until the next one is started.
  isHelperRunning: boolean
  helperStarts: number
  helper: { port: number; token: string } | null
  isPortBusy: boolean
  // Set when a /clear or a resume ended the session this dashboard was on
  // for: the id that ended, the folder it ran in, and which of the two it
  // was. The process goes on under a new id, which takes the dashboard
  // along (holdsDashboard).
  carry: { from: string; root: string | null; reason: 'clear' | 'resume' } | null
  statusLine: string | undefined
  refreshes: number
  plan: Plan | null
  planError: string | null
  board: Dashboard | null
  repos: Record<string, RepoData>
  // Every merged pull request of the repos with more than GitHub's page of
  // them, by "owner/repo" (see pulls.ts).
  histories: Histories
  worktrees: Record<string, string[]>
  overrides: Record<string, Override>
  notes: Note[]
  activity: Record<string, Activity[]>
  decisions: Decision[]
  decisionCounter: number
  mergeErrors: Record<string, Refusal>
  merging: Set<string>
  // Pull requests merged from here, as "repo#number". GitHub can report one
  // as open for a minute after its merge; this keeps the button away and a
  // second merge from running in that minute.
  merged: string[]
  // The same three for drafted releases: why the last Publish click on a
  // project did nothing (by repo, with the tag it was for), the ones being
  // published, and the ones published from here, both as `draftKey` names
  // them.
  publishErrors: Record<string, Refusal & { tag: string }>
  publishing: Set<string>
  published: string[]
  // The app's sessions as the orchestrator last handed them in; null until
  // it did.
  sessions: SessionsReport | null
  wantsRefresh: boolean
  // When the newest refresh whose GitHub read was used started: a refusal
  // made before it is answered by that read.
  readFrom: number
  // Clicks that were taken but could not be finished, for the page to show.
  actionProblems: string[]
  alerted: string[]
  alertProblem: string | null
  // When the user last asked for a test alert on the page.
  testAlertAt: number | null
  // How the last alert went; null until the first one.
  alertState: AlertState | null
  // When a question, hand work or a ready pull request last raised an alert
  // for a project, by repo. Kept in memory only.
  alertedFor: Record<string, number>
  pc: Pc | null
  pcAt: number | null
  githubAt: number | null
  // The user's `Do first` and `Hold` per project; `Auto` is no entry.
  priorities: Record<string, Priority>
  // Since when the user holds every session, and each project on hold.
  holds: Holds
  // Review and privacy results the orchestrator reported, per project.
  ready: Record<string, ReadyReport>
  // What open pull requests wait for, as the orchestrator said, by "repo#number".
  waits: Record<string, PrWait>
  // Whether each shown pull request changes CHANGELOG.md, per commit.
  changelogs: Record<string, Changelog>
  // The PC readings of the last minutes, for the session cap.
  pcHistory: PcReading[]
  // Keys of the wake-ups already sent. null until the store was read and
  // found empty: then the first refresh records what it sees without waking.
  wakes: string[] | null
  // True while the user has switched the wake-ups off.
  isQuiet: boolean
  // True while a message for the session is being handed over.
  isWaking: boolean
  // When the refresh that is running started.
  refreshingSince: number
  // Per project: what its files hold, when the user last opened its window,
  // and how many history lines its window shows.
  projectFiles: Record<string, ProjectFiles>
  seen: Record<string, number>
  depth: Record<string, number>
  // Hand work for the user: the open lists and the number of the last one.
  checklists: Checklist[]
  checklistCounter: number
  // How the last lists ended, the number of the last chain, and when the
  // user last marked a step (a list their own click opens needs no alert).
  listEnds: ListEnd[]
  chainCounter: number
  lastStepClickAt: number | null
  // The lists the start opened, and when, until the first refresh that reads
  // the plan writes their history and alerts the user; null when none waits.
  openedAtStart: { at: number; opened: { list: Checklist }[] } | null
  // Steps whose command the session was asked to type, as "checklist:step":
  // when the user clicked, and when the session said it starts typing (null
  // until then). A step in here takes no second Run click.
  running: Record<string, { askedAt: number; startedAt: number | null }>
  // Runs the page has given up on although the session had started them:
  // their report is still taken for a while, by when the user clicked.
  lateRuns: Record<string, number>
  // The text of each saved checklist file, as "repo/name", as the steps
  // tool wrote it: a file that reads differently was changed by something
  // else and is refused.
  savedTexts: Record<string, string>
  // Counts the refreshes, so that only the newest one writes what it read.
  refreshId: number
  wakingSince: number
  // The restart the user asked for on the page; null without one.
  restart: RestartRequest | null
  // What the user handed in on the page as text: feature requests, the
  // projects they asked for, and the messages of the last minute (kept only
  // to tell a repeat from a new one). Each has the number of its last id.
  requests: FeatureRequest[]
  requestCounter: number
  proposals: Proposal[]
  proposalCounter: number
  sent: SentMessage[]
  // Messages to a project that the session has not taken yet.
  outbox: SentMessage[]
  // Messages the engine still held when last heard of; see `hand.ts`.
  untold: Untold[]
  // Those of them a start of the app has still to send again.
  unsent: Untold[]
  // Per pull request, as "repo#number": when it first read ready and how
  // often it was reviewed, for the numbers of its step.
  prFacts: Record<string, PrFacts>
  // Ideas the sessions offered and proposals for the setup, with the number
  // of the last id.
  ideas: Idea[]
  ideaCounter: number
  // When the last token count was started; null before the first.
  countedAt: number | null
  // The tokens of this session itself (the orchestrator's), as the count
  // last wrote them; they belong to no project and go into the week's tile.
  ownUsage: Buckets
  // How much the last board had to leave out to fit the page: 0 nothing, 1
  // the pull requests' texts, 2 also the plan texts and the steps' accounts.
  leanLevel: number
  // How often each pull request was looked into without an answer that
  // could be read, as "repo#number@commit".
  lookTries: Record<string, number>
  // Per pull request whose checks read failed: whether any of their jobs
  // ran a step, and how often that was asked, as "repo#number@commit".
  starts: Record<string, CheckStart>
  startTries: Record<string, number>
  // The same for the drafted release each card shows, by `draftKey`, with
  // the tries as "repo@tag@commit". In memory only, like the above.
  draftStarts: Record<string, DraftStart>
  draftStartTries: Record<string, number>
}

const idle = (): Live => ({
  isOn: false,
  isRefreshing: false,
  timer: null,
  helperStream: null,
  isHelperRunning: false,
  helperStarts: 0,
  helper: null,
  isPortBusy: false,
  carry: null,
  statusLine: undefined,
  refreshes: 0,
  plan: null,
  planError: null,
  board: null,
  repos: {},
  histories: {},
  worktrees: {},
  overrides: {},
  notes: [],
  activity: {},
  decisions: [],
  decisionCounter: 0,
  mergeErrors: {},
  merging: new Set(),
  merged: [],
  publishErrors: {},
  publishing: new Set(),
  published: [],
  sessions: null,
  wantsRefresh: false,
  readFrom: 0,
  actionProblems: [],
  alerted: [],
  alertProblem: null,
  testAlertAt: null,
  alertState: null,
  alertedFor: {},
  pc: null,
  pcAt: null,
  githubAt: null,
  priorities: {},
  holds: NO_HOLDS,
  ready: {},
  waits: {},
  changelogs: {},
  pcHistory: [],
  wakes: null,
  isQuiet: false,
  isWaking: false,
  refreshingSince: 0,
  projectFiles: {},
  seen: {},
  depth: {},
  checklists: [],
  checklistCounter: 0,
  listEnds: [],
  chainCounter: 0,
  lastStepClickAt: null,
  openedAtStart: null,
  running: {},
  lateRuns: {},
  savedTexts: {},
  refreshId: 0,
  wakingSince: 0,
  restart: null,
  requests: [],
  requestCounter: 0,
  proposals: [],
  proposalCounter: 0,
  sent: [],
  outbox: [],
  untold: [],
  unsent: [],
  prFacts: {},
  ideas: [],
  ideaCounter: 0,
  countedAt: null,
  ownUsage: [],
  leanLevel: 0,
  lookTries: {},
  starts: {},
  startTries: {},
  draftStarts: {},
  draftStartTries: {},
})

// What this session's dashboard holds between refreshes. Every start makes a
// new one. Work that began under an older one compares itself with `live`
// after each wait and stops when it is no longer the current one, so a late
// answer can never write into, or publish over, a newer start.
let live = idle()

// Runs background work whose failure must not surface as an unhandled error.
// Each piece reports its own problems on the board; nothing is lost here.
const quietly = (work: Promise<unknown>): void => {
  void work.catch(() => {})
}

// This mod loads in every session. Only the sessions listed in the store
// start anything, so the repo sessions stay untouched.
const activeSessions = async ($: EngineInterface): Promise<string[]> => {
  const held = await $.store.get('active')

  return Array.isArray(held)
    ? held.filter((id): id is string => typeof id === 'string')
    : []
}

const isActive = async ($: EngineInterface): Promise<boolean> =>
  (await activeSessions($)).includes(await $.session.id())

const folderOf = ($: EngineInterface): Promise<string | null> => $.session.root().catch(() => null)

// Whether this running dashboard is still this session's. After a /clear or
// a resume the session id is new and no `session.start` fires, so the new id
// takes the ended one's place in the store here: only while the ended id
// still holds the dashboard, and only in the folder it ran in, so a resume
// into another project does not take the dashboard along. A /clear never
// changes the folder, so there an unknown folder passes; a resume needs both
// folders known and equal.
const holdsDashboard = async ($: EngineInterface, mine: Live): Promise<boolean> => {
  const id = await $.session.id()
  if ((await activeSessions($)).includes(id)) return true

  const carry = mine.carry
  if (carry === null || id === carry.from) return false

  const drop = (): false => {
    if (mine.carry === carry) mine.carry = null

    return false
  }
  const folder = await folderOf($)
  const isSameFolder =
    carry.reason === 'clear'
      ? carry.root === null || folder === null || folder === carry.root
      : carry.root !== null && folder === carry.root
  if (!isSameFolder) return drop()

  // Read again, after the wait: another session may have taken the dashboard
  // meanwhile, and a second call of this may have written the id already.
  const active = await activeSessions($)
  if (active.includes(id)) return true
  if (!active.includes(carry.from)) return drop()

  const isWritten = await $.store.set('active', [id]).then(
    () => true,
    () => false,
  )
  // Not written: the dashboard is still this session's, and the carry stays
  // for the next look to try again.
  if (!isWritten || mine.carry !== carry) return true

  mine.carry = null
  // Only the session that took a restart request is told when the app is
  // back, so the request follows the dashboard to the new id.
  if (mine.restart?.sessionId === carry.from) {
    mine.restart = { ...mine.restart, sessionId: id }
    await $.store.set('restart', mine.restart).catch(() => {})
  }

  return true
}

// Each limit with a plain name and, when the app gives one, its reset time
// in this PC's local time (the offset of that moment, in case the clocks
// change before it).
const readUsage = async ($: EngineInterface): Promise<Dashboard['usage']> => {
  try {
    const usage = await $.session.usage()

    return usage.rateLimits.map(limit => {
      const resetsAt = limit.resetsAt === undefined ? Number.NaN : Date.parse(limit.resetsAt)

      return {
        name: usageName(limit.kind),
        percent: limit.percentUsed,
        ...(Number.isNaN(resetsAt)
          ? {}
          : { resets: resetWords(resetsAt, new Date(resetsAt).getTimezoneOffset()) }),
      }
    })
  } catch {
    return []
  }
}

const showStatus = ($: EngineInterface, mine: Live, text: string | undefined): void => {
  if (mine.statusLine === text) return

  mine.statusLine = text
  $.ui.status(text)
}

// What the push tool said: its refusal, else its text, else its record.
const pushedWords = (pushed: ToolCallResult): string => {
  if (pushed.deny !== undefined) return pushed.deny
  if (typeof pushed.text === 'string' && pushed.text.trim() !== '') return pushed.text
  try {
    return JSON.stringify(pushed.result) ?? ''
  } catch {
    return ''
  }
}

// Null when the push reached the phone, else why not. The engine's types
// give the tool's record as `{ pushSent, localSent, disabledReason }`, and
// only `pushSent: true` is taken for sent: an answer that merely lacked "not
// sent" once passed for sent (2026-11-25), and `localSent` alone is a
// notification on this PC, not on the phone.
const pushReason = (pushed: ToolCallResult): string | null => {
  if (pushed.deny !== undefined) return 'the app refused it'
  if (pushed.isError === true) return 'the push tool failed'

  const record: { pushSent?: unknown; localSent?: unknown; disabledReason?: unknown } =
    typeof pushed.result === 'object' && pushed.result !== null ? pushed.result : {}
  if (record.pushSent === true) return null
  const known = typeof record.disabledReason === 'string' ? PUSH_REASONS[record.disabledReason] : undefined
  if (known !== undefined) return known
  if (record.localSent === true) return 'the app showed it on this PC only'

  // A build that answers in words alone still says this one plainly.
  return /terminal is active/i.test(pushed.text ?? '') ? AT_APP : 'the app did not confirm it'
}

// Tells the user that something waits, on the phone only: the user wants no
// alert on the desktop (2026-12-15). The app's push tool reaches the phone
// while Remote Control is connected. A push the app does not confirm makes
// the page say that alerts are not arriving, and why; one it skipped because
// the user is at the app does not. An alert that cannot be sent must never
// stop the dashboard.
// `project` is given by an alert that names what waits for a project (a
// question, hand work, a ready pull request). It is remembered with its
// time, so that the card turning to "your turn" for that same thing a
// moment later does not alert a second time.
const alert = async (
  $: EngineInterface,
  mine: Live,
  text: string,
  title: string,
  project?: string,
): Promise<void> => {
  const at = await $.clock.now().catch(() => mine.alertState?.at ?? 0)
  if (project !== undefined) mine.alertedFor = { ...mine.alertedFor, [project]: at }
  let push: string | null = 'the app has no push tool in this session'
  let pushSaid = ''
  try {
    const pushed = await $.tool.call({
      tool: 'PushNotification',
      message: `${title}: ${text}`.slice(0, 200),
      status: 'proactive',
    } as never)
    pushSaid = answerLine(pushedWords(pushed))
    push = pushReason(pushed)
  } catch (caught) {
    // No push tool in this session (the call rejects): the reason above stands.
    pushSaid = answerLine(caught instanceof Error ? caught.message : String(caught))
  }
  // Kept for the `queue` tool: the orchestrator cannot see the phone, and
  // reads there whether alerts arrive.
  mine.alertState = {
    at,
    title,
    way: push === null ? 'push' : push === AT_APP ? 'present' : 'none',
    push,
    ...(pushSaid === '' ? {} : { answer: pushSaid }),
  }
  // Remembered so the page can say that alerts are not arriving, and why,
  // instead of the user finding out by missing one. The page learns of a
  // change at once, not with the next refresh.
  // A push skipped at the app says nothing about the phone: a warning that
  // stands stays, and none is raised.
  const problem =
    push === null ? null : push === AT_APP ? mine.alertProblem : `the push to your phone was not sent (${push})`
  const hasChanged = problem !== mine.alertProblem
  mine.alertProblem = problem
  if (hasChanged) await publish($, mine).catch(() => {})
}

// One alert per pull request when it first becomes ready to merge. The keys
// are stored, so a restart does not announce the same ones again.
const alertReady = async ($: EngineInterface, mine: Live, board: Dashboard): Promise<void> => {
  for (const row of board.rows) {
    // Not on what GitHub said some reads ago, which a look that comes back
    // late can make ready: the next good read alerts.
    if (row.missed !== undefined) continue

    for (const pull of row.pulls ?? []) {
      // Ready means all four parts of the check hold, not green checks alone.
      if (!pull.ready.isReady || pull.pr.hasConflicts) continue

      // Per commit: a pull request that becomes ready again after a push is
      // news again.
      const key = `ready-${row.repo}-${pull.pr.number}-${pull.pr.headOid}`
      if (mine.alerted.includes(key)) continue

      mine.alerted = [...mine.alerted, key].slice(-ALERTS_KEPT)
      // Kept so that a restart does not announce it again; an alert that
      // cannot be kept is raised all the same.
      await $.store.set('alerted', mine.alerted).catch(() => {})
      await alert($, mine, `${row.repo} #${pull.pr.number} is ready to merge`, 'Ready to merge', row.repo)
    }
  }
}

// Builds the board from what is held now, hands it to the helper for the
// page, and keeps the one-line status under the prompt current.
const publish = async (
  $: EngineInterface,
  mine: Live,
  waitsForAlerts = false,
  isSecondTry = false,
): Promise<void> => {
  if (live !== mine || !mine.isOn) return

  const names = named($)
  const now = await $.clock.now()
  const usage = await readUsage($)
  if (live !== mine) return

  const built =
    mine.plan === null
      ? null
      : buildDashboard({
          plan: mine.plan,
          repos: mine.repos,
          overrides: mine.overrides,
          notes: mine.notes,
          activity: mine.activity,
          decisions: mine.decisions,
          mergeErrors: Object.fromEntries(
            Object.entries(mine.mergeErrors).map(([key, held]) => [key, held.reason]),
          ),
          mergedPrs: mine.merged,
          publishErrors: Object.fromEntries(
            Object.entries(mine.publishErrors).map(([repo, held]) => [repo, held.reason]),
          ),
          publishedDrafts: mine.published,
          sessions: mine.sessions,
          alert: mine.alertState,
          testAlertAt: mine.testAlertAt,
          waits: mine.waits,
          pc: mine.pc,
          pcAt: mine.pcAt,
          githubAt: mine.githubAt,
          usage,
          now,
          priorities: mine.priorities,
          holds: mine.holds,
          ready: mine.ready,
          changelogs: mine.changelogs,
          starts: mine.starts,
          draftStarts: mine.draftStarts,
          projectFiles: mine.projectFiles,
          seen: mine.seen,
          pcHistory: mine.pcHistory,
          checklists: mine.checklists,
          listEnds: mine.listEnds,
          running: Object.keys(mine.running),
          restart: mine.restart,
          requests: mine.requests,
          proposals: mine.proposals,
          ideas: mine.ideas,
          prFacts: mine.prFacts,
          ownUsage: mine.ownUsage,
          tzOffset: new Date(now).getTimezoneOffset(),
        })
  // A plan that cannot be used keeps the last good board with the error on
  // it, for as long as the plan stays broken.
  mine.board = mine.planError === null ? built : keepLast(built ?? mine.board, mine.planError)
  // A project seen at work while a restart request is open stays asked
  // until it is marked again, also when a later list shows it idle.
  const noted = noteRestartWork(mine.restart, restartFactsOf(mine.board, now))
  if (noted !== mine.restart && noted !== null) {
    mine.restart = noted
    if (mine.board !== null) mine.board = { ...mine.board, restart: noted }
    await $.store.set('restart', noted).catch(() => {})
    if (live !== mine) return
  }
  // The moment each shown pull request first reads ready is kept for the
  // numbers of its step. The board that is built next carries it. A part
  // that is only missing forgets nothing: after a start the changelog is
  // not looked up yet, and that is no news about the pull request.
  let facts = mine.prFacts
  for (const row of built?.rows ?? []) {
    // What GitHub said some reads ago is no news about a pull request.
    if (row.missed !== undefined) continue

    for (const pull of row.pulls ?? []) {
      facts = noteReady(
        facts,
        prKey(row.repo, pull.pr.number),
        {
          // With conflicts it cannot be merged, whatever its four parts say.
          isReady: pull.ready.isReady && !pull.pr.hasConflicts,
          hasFailed: pull.pr.hasConflicts || pull.ready.parts.some(part => part.state === 'failed'),
          headOid: pull.pr.headOid,
        },
        now,
      )
    }
  }
  if (facts !== mine.prFacts) {
    mine.prFacts = facts
    quietly($.store.set('prFacts', facts))
  }

  if (mine.isPortBusy) {
    showStatus($, mine, names.busy)

    return
  }
  if (mine.board === null) return

  // Not awaited: raising an alert can take a moment, and the page and the
  // next click must not wait for it. The one exception is a tool call: its
  // hook ends when it returns, and an alert still being raised then is lost.
  if (waitsForAlerts) await alertReady($, mine, mine.board).catch(() => {})
  else quietly(alertReady($, mine, mine.board))
  if (live !== mine || mine.board === null || mine.helper === null) return

  const shown = {
    ...mine.board,
    warnings: [
      ...mine.board.warnings,
      ...mine.actionProblems,
      ...(mine.alertProblem === null
        ? []
        : [
            `Alerts are not reaching you: ${mine.alertProblem}. New decisions still show on this page.`,
          ]),
    ],
  }
  // A board that would be too large for the page goes without its long
  // texts from here on, and says so; the page would otherwise stand still.
  const fitted = fitBoard(shown, now, Object.keys(mine.depth).length > 0)
  // Said on the page while it holds, and taken off once the board fits
  // again; the line shows with the next board.
  if (fitted.level !== mine.leanLevel) {
    mine.leanLevel = fitted.level
    mine.actionProblems = mine.actionProblems.filter(one => !LEAN_TEXTS.includes(one))
    const said = LEAN_TEXTS[fitted.level - 1]
    if (said !== undefined) noteProblem(mine, said)
  }
  const view = fitted.view
  // The same number the tile "Waiting on you" and the list "Needs you" show.
  const waiting = view.needs.length
  showStatus($, mine, `Dashboard: ${names.url} · ${waiting} waiting on you`)
  let isRefused = false
  try {
    const answered = await $.http.fetch(`http://127.0.0.1:${mine.helper.port}/board`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dashboard-token': mine.helper.token,
      },
      body: fitted.body,
    })
    isRefused = answered.ok === false
  } catch {
    // The helper is gone or busy; the page says by itself that it gets nothing.
  }
  // The helper refuses a board that is too large, and the page would then
  // stand still without a word. The older history lines are the one thing
  // that grows, so they are folded away and the board is sent once more.
  const opened = Object.keys(mine.depth)
  if (!isRefused || isSecondTry || opened.length === 0 || live !== mine) return

  mine.depth = {}
  for (const repo of opened) await loadProject($, mine, repo)
  noteProblem(mine, TOO_LARGE_TEXT)
  await publish($, mine, false, true)
}

// The user folder: the one Windows names (USERPROFILE), else the one Linux
// and macOS name (HOME), or null when neither names one. Windows comes first,
// so a HOME that a Windows shell sets does not move the folder. Without it
// every path would start at the top of the drive, so the dashboard does not
// start (NO_HOME_TEXT) and no path is built from an empty one.
const homeFolder = async ($: EngineInterface): Promise<string | null> => {
  const windows = ((await $.env.get('USERPROFILE')) ?? '').trim()
  if (windows !== '') return windows
  const home = ((await $.env.get('HOME')) ?? '').trim()

  return home === '' ? null : home
}

const rootPath = async ($: EngineInterface): Promise<string> => {
  const home = await homeFolder($)
  if (home === null) throw new Error(NO_HOME_TEXT)

  return `${home}/.claude/orchestrator`
}

const planPath = async ($: EngineInterface): Promise<string> => `${await rootPath($)}/plan.json`

// Reads what a project's window shows from its files: the summary its
// session wrote, and the newest lines of its history. A project without a
// folder yet simply has neither. Each file is read by itself, so one that
// cannot be read (locked, or too large) hides only itself.
const readProject = async ($: EngineInterface, mine: Live, repo: string): Promise<void> => {
  const dir = mine.plan === null ? null : projectDir(await rootPath($), mine.plan, repo)
  if (dir === null) return

  const depth = mine.depth[repo] ?? HISTORY_SHOWN
  const read = async (name: string): Promise<string | null> => {
    try {
      return String(await $.fs.read(`${dir}/${name}`))
    } catch {
      return null
    }
  }
  let names: string[] = []
  try {
    // Only real files: a link could point anywhere on the disk.
    names = (await $.fs.list(dir))
      .filter(entry => entry.kind === 'file' && !entry.isLink)
      .map(entry => entry.name)
  } catch {
    // No folder yet.
  }
  const summary = names.includes('summary.md')
    ? ((await read('summary.md')) ?? '').trim().slice(0, SUMMARY_MAX) || null
    : null
  // Newest month first, and no further back than the window needs.
  const texts: string[] = []
  let lines: HistoryLine[] = []
  let hasOlder = false
  for (const name of historyNames(names)) {
    const text = await read(name)
    if (text === null) continue

    texts.push(text)
    const found = newestLines(texts, depth + 1)
    lines = found.slice(0, depth)
    hasOlder = found.length > depth
    if (hasOlder) break
  }
  // The plan as the project's session describes it, a paragraph per phase.
  const planText = names.includes('plan.md') ? await read('plan.md') : null
  // The tokens its sessions used, as the count last wrote them.
  const usageText = names.includes('usage.json') ? await read('usage.json') : null
  if (live !== mine) return

  mine.projectFiles = {
    ...mine.projectFiles,
    [repo]: {
      summary,
      lines,
      hasOlder,
      ...(planText === null ? {} : { plan: parsePlanText(planText) }),
      ...(usageText === null ? {} : { usage: parseUsage(usageText) }),
    },
  }
}

// What the count last wrote for this session itself. It belongs to no
// project, so no project's read picks it up.
const readOwnUsage = async ($: EngineInterface, mine: Live): Promise<void> => {
  try {
    const text = String(await $.fs.read(`${await rootPath($)}/projects/${OWN_DIR}/usage.json`))
    if (live === mine) mine.ownUsage = parseUsage(text)
  } catch {
    // Not counted yet.
  }
}

// Every ten minutes the tokens of the projects' sessions, and of this
// session itself, are counted anew by a program of its own in the
// background: it reads the counts in the sessions' transcripts and writes a
// usage.json per project, which the next refresh reads. A count that cannot
// run changes nothing: the page keeps the numbers it has.
const countTokens = async ($: EngineInterface, mine: Live): Promise<void> => {
  const now = await $.clock.now()
  if (live !== mine || !mine.isOn) return
  // Spaced by when the last one was started, not by whether it came back:
  // a count that never settles cannot stop the later ones, and the program
  // itself lets only one run at a time.
  if (mine.countedAt !== null && now - mine.countedAt < USAGE_EVERY_MS) return

  mine.countedAt = now
  // What an earlier count left, so the week's tile does not start a count
  // short of this session's part.
  await readOwnUsage($, mine)
  try {
    const root = await rootPath($)
    const home = (await homeFolder($)) ?? ''
    // The session's project folder, which its transcripts are filed under (a
    // shell `cd` does not move it); failing that, where it is now. Without
    // either only the projects are counted, and the program itself leaves a
    // folder that a project counts to that project.
    const own =
      (await $.session.root().catch(() => null)) || (await $.session.cwd().catch(() => null)) || ''
    await $.process.run(
      usageArgv($.plugin.root, `${root}/plan.json`, `${home}/.claude/projects`, `${root}/projects`, own),
      { timeoutMs: USAGE_TIMEOUT_MS },
    )
  } catch {
    // Tried again at the next turn.
  }
  // Also after a run that failed: an earlier one may have written it.
  await readOwnUsage($, mine)
}

// One history write at a time. A line is added by reading the month's file
// and writing it back with the line, and two of those that cross would lose
// one line. Reads for the window wait in the same line, so none shows a
// file from before a write that has already been answered.
//
// `$.fs.write` writes the whole file, and the app does not promise that it
// is all or nothing; it offers no rename to write beside and swap. So a
// write cut off by a crash or a full disk can leave a file short. What that
// costs: requests.json is a copy of the store, written whole again at its
// next change; a cut-off checklist no longer matches the text the store
// keeps of it, so it is refused when loaded and posted again. A history or
// answers file can lose lines; a cut-off last line is skipped when read
// (files.ts, server/helper.mjs) and the next line starts on a line of its
// own (addLine, addAnswer). The decisions themselves stay in the store.
const inLine = serially()

const loadProject = ($: EngineInterface, mine: Live, repo: string): Promise<void> => {
  const work = inLine(() => readProject($, mine, repo))

  return work.catch(() => {})
}

// Adds a line to a project's history file, which is never cut. The cards
// keep showing the newest steps from the store, so a history that cannot be
// written loses nothing on the page; the page says so and the work goes on.
const remember = (
  $: EngineInterface,
  mine: Live,
  repo: string,
  kind: HistoryKind,
  text: string,
  at: number,
  // A session's longer account of a finished step, for the entry's click.
  detail?: string,
): Promise<void> => {
  const problem = `The history file of ${repo} could not be written. Its steps still show on its card.`
  const work = inLine(async () => {
    const dir = mine.plan === null ? null : projectDir(await rootPath($), mine.plan, repo)
    if (dir === null) return

    const path = `${dir}/${historyName(at)}`
    // A file that exists and cannot be read throws here, and nothing is
    // written: writing "nothing plus one line" would wipe what it holds.
    const before = (await $.fs.exists(path)) ? String(await $.fs.read(path)) : ''
    await $.fs.write(path, addLine(before, { at, kind, text, ...(detail === undefined ? {} : { detail }) }))
    mine.actionProblems = mine.actionProblems.filter(one => one !== problem)
    // The window shows the new line at once, without waiting for a refresh.
    await readProject($, mine, repo)
  })

  return work.catch(() => noteProblem(mine, problem))
}

const loadPlan = async ($: EngineInterface): Promise<Plan | { error: string }> => {
  try {
    return parsePlan(String(await $.fs.read(await planPath($))))
  } catch {
    return { error: 'plan.json could not be read' }
  }
}

// How many open pull requests of one project are looked into and watched:
// the page shows each of them. A lookup can take half a minute and is made
// once per commit, so a project with more open ones than this shows the
// rest as "not looked up yet".
const LOOKED_PER_PROJECT = 4
const LOOKUPS_PER_REFRESH = 3

// Each project's open pull requests, by the latest GitHub data: the ones a
// result may be reported for and a merge may be asked for.
const shownPrs = (mine: Live): Record<string, { number: number; headOid: string }[]> =>
  Object.fromEntries(
    (mine.plan?.projects ?? []).map(project => {
      const data = mine.repos[project.repo]
      const open = data ? openPrs(project.repo, data, mine.merged) : []

      return [project.repo, open.map(pr => ({ number: pr.number, headOid: pr.headOid }))]
    }),
  )

// Asks GitHub which files an open pull request changes, once per pull
// request and commit. An answer that cannot be read is asked for again at
// the next refresh; until then the card says "not looked up yet".
const lookUpChangelogs = async ($: EngineInterface, mine: Live): Promise<void> => {
  const plan = mine.plan
  if (plan === null) return

  const open = Object.entries(shownPrs(mine))
  // What is held for a pull request that is no longer open is dropped, so
  // the list does not grow with every merge. Every open one keeps what it
  // has, also one past the number that is looked into.
  // A project GitHub did not answer for this round keeps what it has: its
  // pull requests are unknown right now, not gone.
  const unknown = plan.projects
    .map(project => project.repo)
    .filter(repo => mine.repos[repo]?.error !== false)
  const isUnknown = (key: string): boolean =>
    unknown.some(repo => key === repo || key.startsWith(`${repo}#`))
  const openKeys = new Set(open.flatMap(([repo, prs]) => prs.map(pr => prKey(repo, pr.number))))
  mine.changelogs = Object.fromEntries(
    Object.entries(mine.changelogs).filter(
      ([key, one]) =>
        openKeys.has(key) ||
        open.some(([repo, prs]) => repo === key && prs.some(pr => pr.number === one.pr)) ||
        isUnknown(key),
    ),
  )
  // A merge that failed for a pull request GitHub no longer lists as open
  // has nothing left to stand beside: it goes with the pull request.
  // A refusal that the state of the data gave goes with the first good read
  // that started after the click: that read makes it untrue.
  const isOutdated = (repo: string, held: Refusal): boolean =>
    held.isTransient === true && held.at < mine.readFrom && mine.repos[repo]?.error === false
  mine.mergeErrors = Object.fromEntries(
    Object.entries(mine.mergeErrors).filter(
      ([key, held]) =>
        isUnknown(key) || (openKeys.has(key) && !isOutdated(key.slice(0, key.lastIndexOf('#')), held)),
    ),
  )
  // A draft published from here is remembered only while GitHub still lists
  // it as a draft. After that the same tag may be drafted anew, and is shown.
  const drafted = new Set(
    plan.projects.flatMap(project =>
      (mine.repos[project.repo]?.drafts ?? []).map(draft => draftKey(project.repo, draft.tagName)),
    ),
  )
  mine.published = mine.published.filter(
    key => drafted.has(key) || unknown.some(repo => key.startsWith(`${repo}@`)),
  )
  // The same for a Publish click that did nothing: its line stays while the
  // card still shows the draft it was for, and goes with it.
  mine.publishErrors = Object.fromEntries(
    Object.entries(mine.publishErrors).filter(([repo, held]) => {
      const data = mine.repos[repo]

      return (
        isUnknown(repo) ||
        (data !== undefined &&
          !isOutdated(repo, held) &&
          shownDraft(repo, data, mine.published)?.tagName === held.tag)
      )
    }),
  )
  // The ones that still need a look, the least tried first: a lookup that
  // keeps failing must not stand in front of the others for good.
  const tryKey = (repo: string, pr: { number: number; headOid: string }): string =>
    `${prKey(repo, pr.number)}@${pr.headOid}`
  const wanted = open
    .flatMap(([repo, prs]) => prs.slice(0, LOOKED_PER_PROJECT).map(pr => ({ repo, pr })))
    .filter(({ repo, pr }) => entryFor(mine.changelogs, repo, pr.number)?.headOid !== pr.headOid)
  mine.lookTries = Object.fromEntries(
    wanted.flatMap(({ repo, pr }) => {
      const tries = mine.lookTries[tryKey(repo, pr)]

      return tries === undefined ? [] : [[tryKey(repo, pr), tries]]
    }),
  )
  const triesOf = (one: (typeof wanted)[number]): number => mine.lookTries[tryKey(one.repo, one.pr)] ?? 0
  // A few per refresh: each can take half a minute, and the refresh waits
  // for them. The rest are asked for in the next minute.
  const now = [...wanted].sort((a, b) => triesOf(a) - triesOf(b)).slice(0, LOOKUPS_PER_REFRESH)
  for (const { repo, pr } of now) {
    mine.lookTries = { ...mine.lookTries, [tryKey(repo, pr)]: triesOf({ repo, pr }) + 1 }
    try {
      const ran = await $.process.run(lookArgv(plan.owner, repo, pr.number), {
        timeoutMs: CHANGELOG_TIMEOUT_MS,
      })
      if (live !== mine) return

      const has = ran.exitCode === 0 ? parseChangelog(ran.stdout) : null
      if (has !== null) {
        // The same answer fills the look into the pull request, and says
        // whether it changes a workflow (see ready.ts).
        const look = parseLook(ran.stdout)
        const touchesWorkflows = parseTouchesWorkflows(ran.stdout)
        mine.changelogs = {
          ...mine.changelogs,
          [prKey(repo, pr.number)]: {
            pr: pr.number,
            headOid: pr.headOid,
            has,
            ...(touchesWorkflows === null ? {} : { touchesWorkflows }),
            ...(look === null ? {} : { look }),
          },
        }
      }
    } catch {
      // gh could not be run: the next refresh tries again.
    }
  }
}

// How often a start is asked for without an answer that can be read, and
// after how long a known answer is asked for again, are in starts.ts: a
// re-run changes what the jobs did without a new commit, and the page must
// not go on offering a merge "without checks" then.

// Whether any job of one commit's failed checks ran a step; null when gh
// cannot be run or its answer cannot be read. Shared by both lookups below.
const askStart = async (
  $: EngineInterface,
  owner: string,
  repo: string,
  oid: string,
): Promise<boolean | null> => {
  try {
    const ran = await $.process.run(startArgv(owner, repo, oid), { timeoutMs: CHANGELOG_TIMEOUT_MS })

    return ran.exitCode === 0 ? parseStart(ran.stdout) : null
  } catch {
    // gh could not be run: the next refresh tries again.
    return null
  }
}

const hasFailedChecks = (pr: { checks: string | null }): boolean =>
  pr.checks === 'FAILURE' || pr.checks === 'ERROR'

// The open pull requests that are looked into and watched, with their project.
const watchedPrs = (mine: Live) =>
  (mine.plan?.projects ?? []).flatMap(project => {
    const data = mine.repos[project.repo]

    return (data ? openPrs(project.repo, data, mine.merged) : [])
      .slice(0, LOOKED_PER_PROJECT)
      .map(pr => ({ repo: project.repo, pr }))
  })

// Whether any job of a pull request's failed checks ran a step, as far as it
// is known for the commit it is at: null while GitHub was not asked or could
// not be read. (After a few tries without an answer `lookUpStarts` records
// the checks as started, which is what GitHub's own word "failed" says.)
const startOf = (
  mine: Live,
  repo: string,
  pr: { number: number; headOid: string },
): boolean | null => {
  const held = mine.starts[prKey(repo, pr.number)]

  return held !== undefined && held.headOid === pr.headOid ? held.hasStarted : null
}

// Asks GitHub, for each watched pull request whose checks read failed,
// whether any of their jobs ran a step. While an account is blocked GitHub
// ends every job without one: such checks did not fail, they never started,
// and no change to the code can fix them. Asked once per pull request and
// commit, and again after half an hour.
const lookUpStarts = async ($: EngineInterface, mine: Live): Promise<void> => {
  const plan = mine.plan
  if (plan === null) return

  const startedAt = await $.clock.now()
  if (live !== mine) return

  const watched = watchedPrs(mine)
  const keyOf = (one: (typeof watched)[number]): string => prKey(one.repo, one.pr.number)
  const tryKey = (one: (typeof watched)[number]): string => `${keyOf(one)}@${one.pr.headOid}`
  // A project GitHub did not answer for keeps what it has: its pull
  // requests are unknown right now, not gone.
  const isUnknown = (key: string): boolean =>
    plan.projects.some(
      project => mine.repos[project.repo]?.error !== false && key.startsWith(`${project.repo}#`),
    )
  // An answer is kept only while its pull request still reads failed at
  // that commit. Checks that run again, or a new commit, start over.
  const failing = watched.filter(one => hasFailedChecks(one.pr))
  mine.starts = Object.fromEntries(
    Object.entries(mine.starts).filter(
      ([key, held]) =>
        isUnknown(key) || failing.some(one => keyOf(one) === key && one.pr.headOid === held.headOid),
    ),
  )
  mine.startTries = Object.fromEntries(
    Object.entries(mine.startTries).filter(
      ([key]) => isUnknown(key) || failing.some(one => tryKey(one) === key),
    ),
  )

  const triesOf = (one: (typeof watched)[number]): number => mine.startTries[tryKey(one)] ?? 0
  const wanted = failing.filter(one => isStartDue(mine.starts[keyOf(one)], startedAt))
  // A few per refresh, the least tried first, like the look into the files.
  const now = [...wanted].sort((a, b) => triesOf(a) - triesOf(b)).slice(0, LOOKUPS_PER_REFRESH)
  for (const one of now) {
    const tries = triesOf(one) + 1
    mine.startTries = { ...mine.startTries, [tryKey(one)]: tries }
    const hasStarted = await askStart($, plan.owner, one.repo, one.pr.headOid)
    if (live !== mine) return
    // After a few tries without an answer the checks count as started, as
    // GitHub's own word "failed" says. That is recorded like an answer, so
    // it is asked for again after a while and can still be corrected. An
    // answer already held for this commit is kept until a new one is read.
    const isGivenUp = hasStarted === null && tries >= START_TRIES && mine.starts[keyOf(one)] === undefined
    if (hasStarted !== null || isGivenUp) {
      mine.starts = {
        ...mine.starts,
        [keyOf(one)]: {
          pr: one.pr.number,
          headOid: one.pr.headOid,
          hasStarted: hasStarted ?? true,
          at: startedAt,
        },
      }
      // An answer ends the count of tries.
      mine.startTries = Object.fromEntries(
        Object.entries(mine.startTries).filter(([key]) => key !== tryKey(one)),
      )
    }
  }
}

// The same question for the drafted release each card shows, when the
// checks of its tag's commit read failed. It only changes the card's words:
// the Publish button still needs checks that passed, and nothing wakes or
// alerts for it.
const lookUpDraftStarts = async ($: EngineInterface, mine: Live): Promise<void> => {
  const plan = mine.plan
  if (plan === null) return

  const startedAt = await $.clock.now()
  if (live !== mine) return

  const failed = failedDrafts(
    plan.projects.map(project => {
      const data = mine.repos[project.repo]

      return { repo: project.repo, draft: data ? shownDraft(project.repo, data, mine.published) : null }
    }),
  )
  const isUnknown = (repo: string): boolean => mine.repos[repo]?.error !== false
  mine.draftStarts = keepDraftStarts(mine.draftStarts, failed, isUnknown)
  mine.draftStartTries = keepDraftTries(mine.draftStartTries, failed, isUnknown)

  const triesOf = (one: FailedDraft): number => mine.draftStartTries[draftTryKey(one)] ?? 0
  const wanted = failed.filter(one => isStartDue(mine.draftStarts[draftKey(one.repo, one.tag)], startedAt))
  const now = [...wanted].sort((a, b) => triesOf(a) - triesOf(b)).slice(0, LOOKUPS_PER_REFRESH)
  for (const one of now) {
    const key = draftKey(one.repo, one.tag)
    const tries = triesOf(one) + 1
    mine.draftStartTries = { ...mine.draftStartTries, [draftTryKey(one)]: tries }
    const hasStarted = await askStart($, plan.owner, one.repo, one.oid)
    if (live !== mine) return

    // Given up after a few tries, as for a pull request: counted as started.
    const isGivenUp = hasStarted === null && tries >= START_TRIES && mine.draftStarts[key] === undefined
    if (hasStarted !== null || isGivenUp) {
      mine.draftStarts = {
        ...mine.draftStarts,
        [key]: { tag: one.tag, headOid: one.oid, hasStarted: hasStarted ?? true, at: startedAt },
      }
      mine.draftStartTries = Object.fromEntries(
        Object.entries(mine.draftStartTries).filter(([name]) => name !== draftTryKey(one)),
      )
    }
  }
}

// Drops the waits of pull requests GitHub no longer lists as open, in the
// repos it answered for this round. The store is written only on a change.
const dropClosedWaits = async ($: EngineInterface, mine: Live): Promise<void> => {
  const open = shownPrs(mine)
  const kept = keepOpenWaits(
    mine.waits,
    repo => mine.repos[repo]?.error === false,
    (repo, pr) => (open[repo] ?? []).some(one => one.number === pr),
  )
  if (kept === mine.waits) return

  mine.waits = kept
  await $.store.set('waits', kept).catch(() => {})
}

// Wakes the session the dashboard runs in for what happened by itself:
// checks that finished, and a working project that reports nothing. Each
// event is sent once; while the user has them switched off, events count as
// handled without being sent, so they do not arrive late.
const wakeUp = async ($: EngineInterface, mine: Live): Promise<void> => {
  const plan = mine.plan
  if (live !== mine || !mine.isOn || plan === null) return

  const now = await $.clock.now()
  if (live !== mine) return

  // Every open pull request the page shows is watched, not only the first.
  const prs = watchedPrs(mine).map(({ repo, pr }) => ({
    repo,
    number: pr.number,
    headOid: pr.headOid,
    checks: pr.checks,
    hasStarted: startOf(mine, repo, pr),
  }))
  const working = plan.projects.flatMap(project => {
    const override = mine.overrides[project.repo]
    if (override?.state !== 'working' || now - override.at > STATUS_MAX_AGE_MS) return []

    // A finished step is a report too.
    const lastStep = mine.activity[project.repo]?.at(-1)?.at ?? override.at

    return [
      {
        repo: project.repo,
        text: override.text,
        at: Math.max(override.at, lastStep),
        isWaiting: override.isWaiting === true,
        // When its sessions last used tokens, by the count (buckets come oldest first).
        activeAt: mine.projectFiles[project.repo]?.usage?.at(-1)?.[0] ?? null,
      },
    ]
  })
  if (mine.wakes === null) {
    // The very first start: what is finished or silent now is not news. It
    // is recorded only once GitHub has answered; otherwise the list would be
    // empty and the first good answer would wake for everything at once.
    if (mine.githubAt === null) return

    // Failed checks whose start is not known yet are recorded both ways:
    // whichever it turns out to be, it was there before the first start and
    // is not news either.
    const either = (hasStarted: boolean) =>
      checkWakes(
        prs.map(pr => ({ ...pr, hasStarted: pr.hasStarted ?? hasStarted })),
        [],
      )
    mine.wakes = [
      ...new Set(
        [...either(true), ...either(false), ...silenceWakes(working, [], now)].flatMap(wake => wake.keys),
      ),
    ]
    await $.store.set('wakes', mine.wakes).catch(() => {})

    return
  }

  const due = [...checkWakes(prs, mine.wakes), ...silenceWakes(working, mine.wakes, now)]
  if (due.length === 0) return
  // Another session may have taken the dashboard over while GitHub was
  // being asked. Then this one must not wake itself any more.
  if (!(await holdsDashboard($, mine)) || live !== mine) return

  // A project GitHub did not answer for keeps its keys: its pull requests
  // are unknown right now, not closed.
  const open = shownPrs(mine)
  const isOpen = (repo: string, number: number): boolean =>
    mine.repos[repo]?.error !== false || (open[repo] ?? []).some(pr => pr.number === number)
  for (const wake of due) {
    // Recorded and stored before the prompt is handed over, so neither a
    // second refresh nor a restart in this moment sends it twice.
    const before = mine.wakes ?? []
    mine.wakes = keepWakes([...before, ...wake.keys], isOpen, WAKES_KEPT)
    await $.store.set('wakes', mine.wakes).catch(() => {})
    if (mine.isQuiet) continue

    // A wake the engine holds for a busy session counts as sent, and the
    // refresh goes on. One that is refused, now or later, is forgotten
    // again, so the next refresh tries once more.
    const forget = async (): Promise<void> => {
      // A dashboard started anew meanwhile owns the list.
      if (live !== mine) return

      mine.wakes = (mine.wakes ?? []).filter(key => !wake.keys.includes(key))
      await $.store.set('wakes', mine.wakes).catch(() => {})
    }
    if (!(await tell($, [wake.text], { onRefused: forget }))) await forget()
    if (live !== mine) return
  }
}

const refresh = async ($: EngineInterface, mine: Live, isUrgent = false): Promise<void> => {
  // On a slow PC one refresh can take longer than a minute. A second one is
  // never started beside it; it is remembered and runs when the first ends.
  if (live !== mine || !mine.isOn) return

  const startedAt = await $.clock.now()
  if (live !== mine) return
  // A refresh that has not come back for five minutes is taken for lost:
  // something it waited for never answered. The next one starts anyway, so
  // the board cannot stand still for good.
  if (mine.isRefreshing && startedAt - mine.refreshingSince < REFRESH_LOST_MS) {
    if (isUrgent) mine.wantsRefresh = true

    return
  }

  mine.isRefreshing = true
  mine.refreshingSince = startedAt
  mine.wantsRefresh = false
  // A refresh taken for lost may still come back later. Only the newest one
  // may write what it read, or say that refreshing is over.
  mine.refreshId += 1
  const myId = mine.refreshId
  try {
    const parsed = await loadPlan($)
    if (live !== mine) return
    if ('error' in parsed) {
      mine.planError = parsed.error
      await publish($, mine)

      return
    }
    mine.plan = parsed
    mine.planError = null
    await announceOpenedAtStart($, mine)
    if (live !== mine) return
    // A priority for a project that left the plan is dropped.
    const kept = Object.fromEntries(
      Object.entries(mine.priorities).filter(([repo]) =>
        parsed.projects.some(project => project.repo === repo),
      ),
    )
    if (Object.keys(kept).length !== Object.keys(mine.priorities).length) {
      mine.priorities = kept
      await $.store.set('priorities', kept).catch(() => {})
      if (live !== mine) return
    }
    // Its hold goes with it: should the project come back, a new hold is a
    // new one, with its own time and its own word to the session.
    const stillHeld = keepHolds(
      mine.holds,
      parsed.projects.map(project => project.repo),
    )
    if (stillHeld !== mine.holds) {
      mine.holds = stillHeld
      await $.store.set('holds', stillHeld).catch(() => {})
      if (live !== mine) return
    }

    const run: Run = (argv, init) => $.process.run(argv, init)
    const isWorktreeTurn = mine.refreshes % WORKTREES_EVERY === 0
    mine.refreshes += 1
    if (isWorktreeTurn) {
      for (const project of parsed.projects) {
        mine.worktrees[project.repo] = await worktreeBranches(
          run,
          `${parsed.clones}/${project.repo}`,
        )
        if (live !== mine) return
      }
    }

    const answered = await fetchAll(run, parsed)
    // The age of what GitHub said counts from here, not from the end of the
    // older pages: Merge and Publish go by it.
    const answeredAt = await $.clock.now()
    const { repos: fetched, held } = await readOlder(run, parsed.owner, answered, mine.histories, mine.repos)
    if (live !== mine || mine.refreshId !== myId) return
    // Written only when a merge or a page came in, not every minute.
    if (JSON.stringify(held) !== JSON.stringify(mine.histories)) quietly($.store.set('pullHistories', held))
    mine.histories = held
    mine.repos = mergeRepos(mine.repos, fetched, mine.worktrees)
    mine.readFrom = startedAt
    if (Object.values(fetched).some(repo => !repo.error)) {
      mine.githubAt = answeredAt
    }
    await lookUpChangelogs($, mine)
    if (live !== mine) return
    await lookUpStarts($, mine)
    if (live !== mine) return
    await lookUpDraftStarts($, mine)
    if (live !== mine) return
    await dropClosedWaits($, mine)
    if (live !== mine) return
    // The first time a project is seen, "now" is when the user last looked:
    // its whole history must not count as unread.
    const firstLook = await $.clock.now()
    const unseen = parsed.projects.filter(project => mine.seen[project.repo] === undefined)
    if (unseen.length > 0) {
      mine.seen = {
        ...mine.seen,
        ...Object.fromEntries(unseen.map(project => [project.repo, firstLook])),
      }
      await $.store.set('seen', mine.seen).catch(() => {})
    }
    for (const project of parsed.projects) {
      await loadProject($, mine, project.repo)
      if (live !== mine) return
    }
    const givenUp = giveUpRuns(mine, await $.clock.now())
    if (live !== mine) return
    await publish($, mine)
    for (const run of givenUp) {
      if (live !== mine) return
      await alert($, mine, run.text, 'Your steps', run.project)
    }
    // Not awaited: the session takes a prompt only once it is idle, and a
    // refresh that waited for that would leave the board stale for as long
    // as the session works. One hand-over at a time.
    // A hand-over that has not come back for five minutes is taken for
    // lost, like a refresh: otherwise one prompt that never settles would
    // stop every later wake-up.
    if (!mine.isWaking || startedAt - mine.wakingSince >= REFRESH_LOST_MS) {
      mine.isWaking = true
      mine.wakingSince = startedAt
      quietly(
        (async () => {
          await tellRestarted($, mine)
          await wakeUp($, mine)
        })().finally(() => {
          mine.isWaking = false
        }),
      )
    }
  } finally {
    if (mine.refreshId === myId) {
      mine.isRefreshing = false
      // Only something that needs fresh data at once (a merge) asks for
      // this, so it cannot turn into a loop.
      if (mine.wantsRefresh && live === mine) quietly(refresh($, mine, true))
    }
  }
}

const without = <Value,>(map: Record<string, Value>, repo: string): Record<string, Value> =>
  Object.fromEntries(Object.entries(map).filter(([name]) => name !== repo))

// The user set a project's priority on its card. `Auto` removes the entry.
const setPriority = async (
  $: EngineInterface,
  mine: Live,
  repo: string,
  value: Priority,
): Promise<void> => {
  // The time is fetched first, so that from the check to the change nothing
  // waits: two clicks that arrive together are taken one after the other.
  const now = await $.clock.now()
  if (live !== mine) return
  if (mine.plan === null || !mine.plan.projects.some(project => project.repo === repo)) return
  if ((mine.priorities[repo] ?? 'auto') === value) return

  mine.priorities =
    value === 'auto' ? without(mine.priorities, repo) : { ...mine.priorities, [repo]: value }
  // Hold also stops: a working session is saved and stopped by the
  // orchestrator, which is told here.
  const held = holdProject(mine.holds, repo, value, reportedWorking(mine).includes(repo), now)
  mine.holds = held.holds
  // What an earlier hold message left is about a hold that has changed now.
  dropProblems(mine, HOLD_NOT_TAKEN)
  await $.store.set('priorities', mine.priorities).catch(() => {})
  await $.store.set('holds', mine.holds).catch(() => {})
  if (live !== mine) return
  await publish($, mine).catch(() => {})
  if (held.lines !== null) quietly(tellHold($, held.lines))
}

// Only a project the orchestrator reported as working has a session to
// save. A row that reads "working" by GitHub alone (a pull request that is
// not ready yet) has nobody to ask.
// The projects the orchestrator reported as working: a hold tells them.
const reportedWorking = (mine: Live): string[] =>
  (mine.board?.rows ?? [])
    .filter(row => row.status.state === 'working' && row.statusAt !== null)
    .map(row => row.repo)
// The projects that work now, by the rule of their cards' badges: the
// orchestrator's report, or the app's session list while it is fresh.
const workingNow = (mine: Live, now: number): string[] => workingAtClick(restartFactsOf(mine.board, now))
// Whether the restart band reads safe now, from the board as last built.
// Once the app has come back there is nothing left to be safe for.
const isRestartSafe = (mine: Live, now: number): boolean =>
  mine.restart?.restartedAt === undefined && restartBand(mine.restart, restartFactsOf(mine.board, now))?.isSafe === true
// The user is alerted when the band turns safe: after the last mark, or
// after the session list that comes after it. Once, not with every list.
const alertIfSafe = async ($: EngineInterface, mine: Live, wasSafe: boolean): Promise<void> => {
  if (wasSafe || !isRestartSafe(mine, await $.clock.now())) return

  await alert($, mine, 'Every working session has saved or stopped, and the session list shows none working.', 'Safe to restart now')
}

const HOLD_NOT_TAKEN =
  'The session did not take the message about the hold. It reads the hold with its next look at the queue.'

// The hold itself stands whether or not the session takes the message: the
// queue says it too. A message that was not taken is said on the page.
const tellHold = async ($: EngineInterface, lines: string[]): Promise<void> => {
  if (await tell($, lines)) return

  const mine = live
  if (!mine.isOn) return

  noteProblem(mine, HOLD_NOT_TAKEN)
  await publish($, mine).catch(() => {})
}

// "Hold all" and "Let sessions run": stored, shown, and told once.
const holdAllClick = async ($: EngineInterface, mine: Live, isOn: boolean): Promise<void> => {
  const now = await $.clock.now()
  if (live !== mine) return

  const onHold = Object.keys(mine.priorities).filter(repo => mine.priorities[repo] === 'hold')
  const changed = holdAll(mine.holds, isOn, reportedWorking(mine), onHold, now)
  if (changed === null) return

  mine.holds = changed.holds
  dropProblems(mine, HOLD_NOT_TAKEN)
  await $.store.set('holds', mine.holds).catch(() => {})
  await publish($, mine).catch(() => {})
  quietly(tellHold($, changed.lines))
}

// The user asks for a test alert, to see whether alerts reach the phone. It
// goes the way every alert goes, and the page's foot then says how it went.
// A click within the 30 seconds is not taken; the board goes out anyway, so
// the page learns from it how long the next one waits and claims nothing.
const testAlertClick = async ($: EngineInterface, mine: Live): Promise<void> => {
  const now = await $.clock.now()
  if (live !== mine) return
  if (!mayTestAlert(mine.testAlertAt, now)) {
    await publish($, mine).catch(() => {})

    return
  }

  mine.testAlertAt = now
  await alert($, mine, 'This is a test alert from your dashboard.', 'Test alert')
  // Marked so the page's foot shows what the app answered: the user clicked
  // to find out whether alerts arrive.
  if (mine.alertState !== null) mine.alertState = { ...mine.alertState, isTest: true }
  await publish($, mine).catch(() => {})
}

const noteProblem = (mine: Live, text: string): void => {
  mine.actionProblems = [...mine.actionProblems.filter(one => one !== text), text].slice(-5)
}

const dropProblems = (mine: Live, start: string): void => {
  mine.actionProblems = mine.actionProblems.filter(one => !one.startsWith(start))
}

// Hands a message to the session the dashboard runs in. False when the
// session did not take it.
// How long a hand-over is waited for. An idle session takes a prompt well
// within this; a busy one takes it when its turn ends, and nothing waits
// for that.
const HAND_WAIT_MS = 1500
let handCount = 0

// What to do when more is known of a message that was handed over: `onIn`
// once it is known to be in, `onRefused` when the engine refuses it after
// it was held. Kept by the message's key, in memory only.
type Later = { onIn?: () => void; onRefused?: () => Promise<void> }
const handed = new Map<string, Later & { isIn: boolean }>()
const HANDED_KEPT = 200

// The whole list goes to the store: what a start has still to send again,
// and what was handed over since. A dashboard that was started anew
// meanwhile owns the store, so an older one writes nothing.
const saveUntold = ($: EngineInterface, mine: Live): void => {
  if (live !== mine) return

  quietly($.store.set('untold', [...mine.unsent, ...mine.untold]))
}

// A message is known to be in: it leaves the list, and whoever waited for
// that hears of it once. `isFinal` when the engine itself said so; a turn
// that started only lets it be concluded, and a refusal may still follow.
const entered = ($: EngineInterface, mine: Live, key: string, isFinal: boolean): void => {
  if (mine.untold.some(one => one.key === key)) {
    mine.untold = dropUntold(mine.untold, key)
    saveUntold($, mine)
  }
  const later = handed.get(key)
  if (later === undefined) return
  if (isFinal) handed.delete(key)
  if (later.isIn) return

  later.isIn = true
  later.onIn?.()
}

// Hands a message to the session. True when the session took it or the
// engine holds it for the session's next turn; false when it was refused.
// It never waits for a busy session, because the engine does not always say
// when a held prompt went in (see `hand.ts`). The message is listed before
// it is handed over and leaves the list when it is known to be in, so a
// dashboard that stops at any moment loses none. `later.onRefused` runs when
// a held message is refused after all; without one the page says so.
const tell = async ($: EngineInterface, lines: string[], later: Later = {}): Promise<boolean> => {
  const text = lines.join('\n')
  const mine = live
  const at = await $.clock.now().catch(() => 0)
  handCount += 1
  const key = `${at}-${handCount}`
  mine.untold = addUntold(mine.untold, { key, text, at })
  saveUntold($, mine)
  handed.set(key, { ...later, isIn: false })
  for (const old of [...handed.keys()].slice(0, -HANDED_KEPT)) handed.delete(old)

  const refusedLate = (): void => {
    handed.delete(key)
    mine.untold = dropUntold(mine.untold, key)
    saveUntold($, mine)
    if (later.onRefused !== undefined) {
      quietly(later.onRefused())

      return
    }
    if (live !== mine || !mine.isOn) return

    noteProblem(
      mine,
      `The session did not take a message from the dashboard: ${JSON.stringify((lines[0] ?? '').slice(0, 120))}. Tell it yourself.`,
    )
    quietly(publish($, mine))
  }
  const how = await handOver(
    () => $.prompt.submit({ text }),
    () => $.clock.sleep(HAND_WAIT_MS),
    { onLate: isIn => (isIn ? entered($, mine, key, true) : refusedLate()) },
  )
  if (how === 'in') entered($, mine, key, true)
  if (how === 'refused') {
    // The caller hears of it by the answer and acts on it itself.
    handed.delete(key)
    mine.untold = dropUntold(mine.untold, key)
    saveUntold($, mine)
  }

  return how !== 'refused'
}

// After a start of the app: what was not known to be in when the dashboard
// stopped is sent once more, as one message that says so. From the moment
// it is handed over it is listed like any other message.
const tellAgain = async ($: EngineInterface, mine: Live): Promise<void> => {
  const now = await $.clock.now()
  if (live !== mine || !mine.isOn || mine.unsent.length === 0) return

  const again = sentAgain(mine.unsent, now)
  const text = againText(again, now)
  if (text === null) return

  const keys = new Set(again.map(one => one.key))
  const drop = (): void => {
    mine.untold = mine.untold.filter(one => !keys.has(one.key))
    saveUntold($, mine)
  }
  const refused = (): void => {
    // Back among what a start has still to send, so the next one tries again.
    mine.untold = mine.untold.filter(one => !keys.has(one.key))
    mine.unsent = [...mine.unsent, ...again]
    saveUntold($, mine)
    if (live !== mine) return

    noteProblem(
      mine,
      `${again.length} message(s) from before the dashboard started could not be handed to the session. Ask it to read the queue.`,
    )
    quietly(publish($, mine))
  }
  mine.unsent = []
  mine.untold = [...mine.untold, ...again]
  saveUntold($, mine)
  const how = await handOver(
    () => $.prompt.submit({ text }),
    () => $.clock.sleep(HAND_WAIT_MS),
    { onLate: isIn => (isIn ? drop() : refused()) },
  )
  if (how === 'in') drop()
  if (how === 'refused') refused()
}

// How long a step stays "running" without a word from the session before
// the page gives it back to the user.
const RUN_GIVEN_UP_MS = 10 * 60_000
// How long after the click the report of a run is still taken when the
// session had started it: the session can be busy for longer than the page
// should keep the step from the user.
const RUN_LATE_MS = 30 * 60_000
const SAVED_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const SAVED_NAME_TEXT =
  'A saved checklist has a name of small letters, digits and dashes, at most 40 long.'

const saveLists = async ($: EngineInterface, mine: Live): Promise<void> => {
  await $.store.set('checklists', mine.checklists).catch(() => {})
  await $.store.set('listEnds', mine.listEnds).catch(() => {})
}

// A list the user's own click opened is in front of them already.
const OWN_CLICK_MS = 2 * 60_000

// After every change to the lists: finished ones leave, and the lists
// behind them open. The caller writes their history (`rememberOpened`) after
// its own line, and alerts the user about them (`alertOpened`).
const settleLists = async ($: EngineInterface, mine: Live, now: number): Promise<ReturnType<typeof advance>> => {
  const moved = advance(mine.checklists, mine.listEnds, now)
  mine.checklists = moved.held
  mine.listEnds = moved.ends
  await saveLists($, mine)

  return moved
}
const rememberOpened = async (
  $: EngineInterface,
  mine: Live,
  opened: { list: Checklist }[],
  now: number,
): Promise<void> => {
  for (const { list } of opened) {
    await remember($, mine, list.project, 'note', `Steps for you: "${list.title}" (${stepCount(list)})`, now)
  }
}
const alertOpened = async (
  $: EngineInterface,
  mine: Live,
  opened: { list: Checklist }[],
  now: number,
): Promise<void> => {
  if (mine.lastStepClickAt !== null && now - mine.lastStepClickAt < OWN_CLICK_MS) return

  for (const { list } of opened) {
    await alert($, mine, `${list.project}: ${list.title}`, 'Your steps', list.project)
  }
}
// The lists the start opened get what a list opened during a run gets, once
// the plan is read. The lists are saved after the history line, so a stop in
// between writes the line again at the next start rather than never.
const announceOpenedAtStart = async ($: EngineInterface, mine: Live): Promise<void> => {
  const started = mine.openedAtStart
  if (started === null) return

  mine.openedAtStart = null
  // A list closed since the start is not announced.
  const opened = started.opened.filter(({ list }) => mine.checklists.some(one => one.id === list.id))
  await rememberOpened($, mine, opened, started.at)
  await saveLists($, mine)
  await publish($, mine).catch(() => {})
  await alertOpened($, mine, opened, await $.clock.now())
}
const stepCount = (list: Checklist): string => `${list.steps.length} step${list.steps.length === 1 ? '' : 's'}`

// The user marked the current step done or skipped. The session is told, so
// a project that waits for the user's hand work can go on.
const stepClick = async (
  $: EngineInterface,
  mine: Live,
  click: {
    checklist: string
    step: number
    action: 'done' | 'skip' | 'failed'
    note?: string
    answer?: string
  },
): Promise<void> => {
  const now = await $.clock.now()
  const done = pageStep(mine.checklists, click, now)
  if (!('error' in done)) mine.lastStepClickAt = now
  if ('error' in done) {
    // Done without the answer the step asks for. The page holds Done back
    // until one is typed, so this is a page from before answers: it is told.
    if (done.error === NEEDS_ANSWER) {
      noteProblem(mine, `Not done: ${done.error}`)
      await publish($, mine).catch(() => {})
    }

    // Otherwise a page that has not caught up, or a double click: nothing to do.
    return
  }

  const list = done.checklist
  const next = activeIndex(list)
  mine.checklists = done.held
  // Done or skipped, the step is no longer in front of the user, so nothing
  // runs for it now. One that "did not work" stays in front: a run that was
  // asked for on it must still be able to report, and must not be asked twice.
  if (click.action !== 'failed') {
    mine.running = without(mine.running, `${list.id}:${click.step}`)
    mine.lateRuns = without(mine.lateRuns, `${list.id}:${click.step}`)
  }
  dropProblems(mine, 'Not run:')
  dropProblems(mine, 'Not done:')
  const moved = await settleLists($, mine, now)
  const after = next === -1 ? nextWords(list.id, mine.checklists, mine.listEnds, moved.opened) : ''
  // What the user wrote about a step that did not work, as the rules kept it.
  // Only when this click brought a text: an older one on the step is not
  // what the user says now.
  const wrote =
    click.action === 'failed' && click.note !== undefined
      ? (list.steps[click.step - 1]?.userNote ?? '')
      : ''
  await remember(
    $,
    mine,
    list.project,
    'hand',
    `"${list.title}": ${done.said}${wrote === '' ? '' : ` You wrote: ${wrote}`}${done.answer === '' ? '' : ` You answered: ${done.answer}`}`,
    now,
  )
  await rememberOpened($, mine, moved.opened, now)
  // The label was written by a session and the answer by the user: both are
  // quoted as JSON, so the answer's line breaks travel as \n on one line.
  const asks = list.steps[click.step - 1]?.asks ?? ''
  // The page shows the next step at once. The session takes the message
  // only when it is idle, so that is not waited for.
  await publish($, mine).catch(() => {})
  const lines =
    click.action === 'failed'
      ? [
          'Dashboard: the user says a step of their hand work did not work.',
          `Project: ${list.project}`,
          `Checklist ${list.id} ${JSON.stringify(list.title)}: ${JSON.stringify(done.said)}`,
          wrote === ''
            ? 'The user wrote nothing about what happened.'
            : `What happened (the user's own words): ${JSON.stringify(wrote)}`,
          `The checklist stays on this step. Find out what went wrong, with the session working on ${list.project} where it knows more, then put a note on the step or correct the list with the steps tool.`,
        ]
      : [
          'Dashboard: the user marked a step of their hand work on the dashboard page.',
          `Project: ${list.project}`,
          `Checklist ${list.id} ${JSON.stringify(list.title)}: ${JSON.stringify(done.said)}`,
          ...(done.answer === ''
            ? []
            : [`Answer to ${JSON.stringify(asks)} (the user's own words): ${JSON.stringify(done.answer)}`]),
          next === -1
            ? `The checklist is finished.${after === '' ? '' : ` ${after}`}`
            : `Next for the user: step ${next + 1}, ${JSON.stringify(list.steps[next]?.text ?? '')}`,
          `Pass this on to the session working on ${list.project} if it waits for it.`,
        ]
  quietly(
    (async () => {
      const isTold = await tell($, lines)
      if (isTold) return

      noteProblem(mine, 'The session could not be told about your step. The step counts all the same.')
      await publish($, mine).catch(() => {})
    })(),
  )
}

// The user pressed Run on a step. The dashboard itself may not type into
// the app's Terminal panel, so it asks the session to: once per click, with
// the stored command and nothing a page sent.
const runClick = async (
  $: EngineInterface,
  mine: Live,
  click: { checklist: string; step: number; fingerprint: string; confirmed: boolean },
): Promise<void> => {
  const clickedAt = await $.clock.now()
  if (live !== mine) return

  const check = runCheck(mine.checklists, click, new Set(Object.keys(mine.running)))
  // A page that has not caught up: the next board shows it where things are.
  if ('error' in check && check.isLate === true) return
  if ('error' in check) {
    noteProblem(mine, `Not run: ${check.error}`)
    await publish($, mine).catch(() => {})

    return
  }
  // Marked at once, before anything waits, so a second click finds it asked.
  // The time is `clickedAt`, read before the check.
  mine.running = { ...mine.running, [check.key]: { askedAt: clickedAt, startedAt: null } }
  const list = mine.checklists.find(one => one.id === click.checklist)
  dropProblems(mine, 'Not run:')
  dropProblems(mine, 'No report came back')
  await publish($, mine).catch(() => {})
  // The session takes a message only once it is idle, which can be long
  // after the click. So the message does not let it type straight away: it
  // must first ask whether this run is still wanted (`starting`). A message
  // that arrives late, or twice, then types nothing.
  const isTold = await tell($, [
    'Dashboard: the user clicked Run on a step of their hand work.',
    `Project: ${list?.project ?? ''}`,
    `Checklist ${click.checklist} ${JSON.stringify(list?.title ?? '')}, step ${click.step}: ${JSON.stringify(list?.steps[click.step - 1]?.text ?? '')}`,
    `First call the steps tool with id ${click.checklist}, step ${click.step} and starting true. Only if it answers "Go", type exactly the one line between the markers into the Terminal panel with run_in_terminal, and nothing else. It is the command you put on this step with the steps tool.`,
    '--- command ---',
    check.command,
    '--- end ---',
    `Tab title: ${JSON.stringify(check.title)}. Then read the tab and report with the steps tool: id ${click.checklist}, step ${click.step}, and ran (its last lines) with worked true when they show that it did what the step says, or notRun (why not).`,
  ])
  if (isTold) return

  // `live`, not `mine`: the dashboard may have been started anew meanwhile.
  live.running = without(live.running, check.key)
  noteProblem(live, 'Not run: the session could not be told. Try again.')
  await publish($, live).catch(() => {})
}

// What the page says when a started run was given up; a report that still
// arrives takes the line away again.
const noReportText = (title: string, step: string | number): string =>
  `No report came back for the command of "${title}", step ${step}.`

// A run must not hold its step for ever: ten minutes after the click when
// the session never said it starts, ten minutes after it started when it
// never reported. Giving up is safe: a message that still arrives later
// asks first, and is told not to type. A run that had started may have
// typed its line, so its report is still taken until half an hour after the
// click; the step itself is back in the user's hands meanwhile.
const giveUpRuns = (mine: Live, now: number): { project: string; text: string }[] => {
  const givenUp: { project: string; text: string }[] = []
  mine.lateRuns = Object.fromEntries(
    Object.entries(mine.lateRuns).filter(([, askedAt]) => now - askedAt < RUN_LATE_MS),
  )
  for (const [key, run] of Object.entries(mine.running)) {
    if (now - (run.startedAt ?? run.askedAt) < RUN_GIVEN_UP_MS) continue

    const [id, step] = key.split(':')
    const list = mine.checklists.find(one => one.id === id)
    const title = list?.title ?? id
    mine.running = without(mine.running, key)
    // The list left "Needs you" at the click and comes back now: the user
    // is told, as nobody else will.
    const project = list?.project ?? id ?? ''
    givenUp.push({
      project,
      text: `${project}: "${title}", step ${step}: the run was not reported. Look at the Terminal panel, or click Run again.`,
    })
    if (run.startedAt !== null && now - run.askedAt < RUN_LATE_MS) {
      mine.lateRuns = { ...mine.lateRuns, [key]: run.askedAt }
    }
    noteProblem(
      mine,
      run.startedAt === null
        ? `No report came back for the command of "${title}", step ${step}: the orchestrator did not get to it. Run it again, or run it yourself and press Done.`
        : `${noReportText(title ?? '', step ?? '')} Look at the Terminal panel; run it again if it did not run.`,
    )
  }

  return givenUp
}

// Set when this process took a restart request. A request found in the
// store that this process did not take means the app has been restarted.
let restartAskedHere: number | null = null

// The user asks for a restart of the app, or takes that back. The session is
// told once; the page reads "safe" only when it has marked every project.
const restartClick = async (
  $: EngineInterface,
  mine: Live,
  want: 'ask' | 'cancel',
): Promise<void> => {
  const now = await $.clock.now()
  if (want === 'cancel') {
    if (mine.restart === null) return

    mine.restart = null
    restartAskedHere = null
    await $.store.set('restart', null).catch(() => {})
    // The band goes at once; the session hears of it when it is idle.
    await publish($, mine).catch(() => {})
    await tell($, [
      'Dashboard: the user took the restart request back. Tell the sessions you asked to save that they can carry on.',
    ])

    return
  }
  const working = workingNow(mine, now)
  const asked = askRestart(mine.restart, working, now)
  if (!asked.isNew) return

  mine.restart = asked.held
  restartAskedHere = asked.held.askedAt
  await $.store.set('restart', mine.restart).catch(() => {})
  await publish($, mine).catch(() => {})
  // Only from the moment the session has the request can anything read
  // "safe"; a request the engine merely holds for a busy session is not
  // there yet. `live`, not `mine`: the dashboard may have been started anew
  // meanwhile, and the request may be gone (cancelled) or be a newer one.
  const markTold = async (): Promise<void> => {
    const toldAt = await $.clock.now()
    const sessionId = await $.session.id()
    const now2 = live
    if (now2.restart?.askedAt !== asked.held.askedAt || now2.restart.toldAt !== undefined) return

    now2.restart = { ...now2.restart, toldAt, sessionId }
    await $.store.set('restart', now2.restart).catch(() => {})
    await publish($, now2).catch(() => {})
  }
  const refused = async (): Promise<void> => {
    const now2 = live
    if (now2.restart?.askedAt !== asked.held.askedAt) return

    now2.restart = null
    restartAskedHere = null
    await $.store.set('restart', null).catch(() => {})
    noteProblem(now2, 'The restart request could not be handed to the session. Ask again.')
    await publish($, now2).catch(() => {})
  }
  const isHanded = await tell($, [
    'Dashboard: the user asks to restart the Claude app from the dashboard page.',
    `Working now: ${working.join(', ') || 'none'}.`,
    `Ask each working session to commit and push what is whole, write down where it is, stop its background work and answer "saved". Mark each with the restart tool: project and saved, or stopped when it is not running. Then hand in the app's sessions with the sessions tool. The page reads "Safe to restart now" only when every working project is marked and a session list handed in after the last mark, at most ${RESTART_LIST_MS / 60_000} minutes old, shows none of them working.`,
  ], {
    onIn: () => quietly(markTold()),
    onRefused: refused,
  })
  if (!isHanded) await refused()
}

// After the app came back: the session is told once what each project said
// when it saved, and to resume them. Tried again at each refresh until taken.
const tellRestarted = async ($: EngineInterface, mine: Live): Promise<void> => {
  const held = mine.restart
  if (held === null || held.restartedAt !== undefined || restartAskedHere === held.askedAt) return
  // Only the session that took the request is told it is over: another
  // session that took the dashboard over did not restart anything.
  if (held.sessionId !== undefined && held.sessionId !== (await $.session.id())) return
  // One hand-over of this message at a time, so it cannot be sent twice
  // while the first one still waits for the session.
  if (isTellingRestarted) return
  isTellingRestarted = true
  try {
    await handRestarted($, mine, held)
  } finally {
    isTellingRestarted = false
  }
}

let isTellingRestarted = false

const handRestarted = async (
  $: EngineInterface,
  mine: Live,
  held: RestartRequest,
): Promise<void> => {

  const isTold = await tell($, [
    'Dashboard: the Claude app was restarted after the restart request on the dashboard page.',
    'What each project said when it saved:',
    ...Object.entries(held.projects).map(
      ([repo, mark]) => `${repo} (${mark.state}): ${JSON.stringify(mark.text ?? 'no answer')}`,
    ),
    restartedLine(
      mine.holds,
      Object.keys(mine.priorities).filter(repo => mine.priorities[repo] === 'hold'),
    ),
  ])
  if (!isTold || live !== mine || mine.restart !== held) return

  mine.restart = { ...held, restartedAt: await $.clock.now() }
  await $.store.set('restart', mine.restart).catch(() => {})
  await publish($, mine).catch(() => {})
}

// A checklist the steps tool was asked to keep: its steps as a small file in
// the project's folder, and a mark of that file's text in the store.
const saveChecklist = async (
  $: EngineInterface,
  mine: Live,
  plan: Plan,
  list: Checklist,
  name: string,
): Promise<void> => {
  const dir = projectDir(await rootPath($), plan, list.project)
  if (dir === null) return

  const text = JSON.stringify(savedFormOf(list), null, 2)
  try {
    await $.fs.write(`${dir}/checklists/${name}.json`, text)
    // The whole text is kept, not a short mark of it: a mark can be matched
    // by a file made for the purpose.
    mine.savedTexts = { ...mine.savedTexts, [`${list.project}/${name}`]: text }
    await $.store.set('savedTexts', mine.savedTexts)
  } catch {
    noteProblem(mine, `The checklist "${name}" could not be saved. It is on the page all the same.`)
  }
}

// The order a post asks for, kept when the steps come from a saved file.
const orderOf = (input: Record<string, unknown>): Record<string, unknown> => ({
  ...(input.after === undefined ? {} : { after: input.after }),
  ...(input.gate === undefined ? {} : { gate: input.gate }),
})

// Several lists in one order, posted at once: each saved one is read first,
// then the chain is checked whole and posted, or refused whole.
const postChainCall = async (
  $: EngineInterface,
  mine: Live,
  plan: Plan,
  input: Record<string, unknown>,
  repos: string[],
  now: number,
  afterChange: () => Promise<unknown>,
): Promise<{ result: string } | { deny: string }> => {
  const stray = ['project', 'title', 'steps', 'after', 'saveAs', 'fromSaved', 'gate'].filter(key => input[key] !== undefined)
  if (stray.length > 0) {
    return {
      deny: `A chain takes only chain and lists; ${stray.join(', ')} belong${stray.length === 1 ? 's' : ''} inside each list.`,
    }
  }
  const lists: unknown[] = []
  for (const [index, entry] of (Array.isArray(input.lists) ? input.lists : []).entries()) {
    if (isObject(entry) && entry.saveAs !== undefined) {
      return { deny: `List ${index + 1}: a list in a chain is not saved; post it alone with saveAs first.` }
    }
    if (!isObject(entry) || entry.fromSaved === undefined) {
      lists.push(entry)
      continue
    }
    const loaded = await loadChecklist($, mine, plan, entry.project, entry.fromSaved)
    if ('error' in loaded) return { deny: `List ${index + 1}: ${loaded.error}` }
    lists.push({ ...loaded.value, ...orderOf(entry), project: entry.project })
  }
  const chainId = `q${mine.chainCounter + 1}`
  const first = mine.checklistCounter + 1
  const posted = postChain(
    { chain: input.chain, lists: Array.isArray(input.lists) ? lists : input.lists },
    mine.checklists,
    repos,
    now,
    index => `c${first + index}`,
    chainId,
  )
  if ('error' in posted) return { deny: posted.error }

  mine.checklists = posted.held
  mine.checklistCounter += posted.lists.length
  mine.chainCounter += 1
  await $.store.set('checklistCounter', mine.checklistCounter)
  await $.store.set('chainCounter', mine.chainCounter)
  for (const list of posted.lists) {
    const words =
      list.after === undefined
        ? `Steps for you: "${list.title}" (${stepCount(list)})`
        : `Steps for later: "${list.title}" (${stepCount(list)}), after ${list.after}`
    await remember($, mine, list.project, 'note', words, now)
  }
  await afterChange()
  const head = posted.lists[0]
  if (head !== undefined) {
    await alert($, mine, `${head.project}: ${head.title}`, 'Your steps', head.project)
  }
  const ids = posted.lists.map(one => one.id)
  const gates = posted.lists.flatMap((one, index) => {
    const follower = posted.lists[index + 1]

    return one.gate === true && follower !== undefined
      ? [`${follower.id} only after your go (${one.id} has a gate)`]
      : []
  })

  return {
    result: `Chain ${chainId} is on the dashboard: "${head?.chain?.title ?? ''}", lists ${ids.join(', ')} in this order. ${ids[0]} can be worked now; each later list opens when the one before it is finished${gates.length === 0 ? '' : `, ${gates.join(', ')}`}.`,
  }
}

// Reads a saved checklist back. Its commands count as put there by the steps
// tool only while the file is the one that tool wrote.
const loadChecklist = async (
  $: EngineInterface,
  mine: Live,
  plan: Plan,
  project: unknown,
  name: unknown,
): Promise<{ value: Record<string, unknown> } | { error: string }> => {
  if (typeof name !== 'string' || !SAVED_NAME.test(name)) return { error: SAVED_NAME_TEXT }

  const dir = typeof project === 'string' ? projectDir(await rootPath($), plan, project) : null
  if (dir === null) return { error: `Unknown project "${String(project)}".` }

  const unreadable = { error: `The saved checklist "${name}" could not be read.` }
  const path = `${dir}/checklists/${name}.json`
  let text = ''
  try {
    if (!(await $.fs.exists(path))) return { error: `${String(project)} has no saved checklist "${name}".` }
    text = String(await $.fs.read(path))
  } catch {
    return unreadable
  }
  if (mine.savedTexts[`${String(project)}/${name}`] !== text) {
    return {
      error: `The saved checklist "${name}" was changed outside the dashboard. Post its steps again with saveAs.`,
    }
  }
  try {
    const value: unknown = JSON.parse(text)

    return isObject(value) ? { value } : unreadable
  } catch {
    return unreadable
  }
}

// A copy of a project's requests in its own folder, where its session can
// read them. The store stays the one the dashboard works from, so a copy
// that cannot be written loses nothing; the page says so.
const copyRequests = ($: EngineInterface, mine: Live, repo: string): Promise<void> => {
  const problem = `The request list of ${repo} could not be written to its folder. The requests still show here.`
  const work = inLine(async () => {
    const dir = mine.plan === null ? null : projectDir(await rootPath($), mine.plan, repo)
    if (dir === null) return

    const own = mine.requests.filter(one => one.project === repo)
    await $.fs.write(`${dir}/requests.json`, `${JSON.stringify(own, null, 2)}\n`)
    mine.actionProblems = mine.actionProblems.filter(one => one !== problem)
  })

  return work.catch(() => noteProblem(mine, problem))
}

// A click that comes before the plan is read cannot be checked against the
// projects. It is not kept; the page says so, and offers the text back.
const notStarted = async ($: EngineInterface, mine: Live, start: string): Promise<void> => {
  noteProblem(mine, `${start} the dashboard is still starting. Send it again.`)
  await publish($, mine).catch(() => {})
}

// What the page shows for a text the dashboard did not take. An accepted
// request or message takes all of them away: the page matches these lines to
// the last text sent, and a stale one would call a delivered text refused.
const dropRefusals = (mine: Live, repo: string): void => {
  dropProblems(mine, 'Request not saved:')
  dropProblems(mine, 'Message not sent:')
  dropProblems(mine, `Your message to ${repo} could not`)
}

const OUTBOX_KEPT = 20
const NOT_STORED = 'is on the page, but it could not be saved: a restart of the app would lose it.'

const isStored = ($: EngineInterface, key: string, value: unknown): Promise<boolean> =>
  $.store.set(key, value).then(
    () => true,
    () => false,
  )

const messageLines = (message: SentMessage): string[] => [
  'Dashboard: the user wrote to a project on the dashboard page.',
  `Project: ${message.project}`,
  `Message (the user's own words): ${JSON.stringify(message.text)}`,
  `Pass it on to the session working on ${message.project}, in these words.`,
]

// Hands one message to the session. Until the session has taken it, it
// waits in the store, so a restart in between does not lose what the page
// called sent; `start` hands such a message over again.
const handMessage = async ($: EngineInterface, message: SentMessage): Promise<void> => {
  const isSame = (one: SentMessage): boolean =>
    one.project === message.project && one.text === message.text && one.at === message.at
  // Forgotten again, so that sending it once more is not taken for a
  // double click. `live`, not the start the click came in under: this can
  // run long after.
  const refused = async (): Promise<void> => {
    const mine = live
    if (!mine.isOn) return

    mine.sent = mine.sent.filter(one => !isSame(one))
    noteProblem(
      mine,
      `Your message to ${message.project} could not be handed to the session. Send it again.`,
    )
    await publish($, mine).catch(() => {})
  }
  const isTold = await tell($, messageLines(message), { onRefused: refused })
  const mine = live
  if (!mine.isOn || !mine.outbox.some(isSame)) return

  mine.outbox = mine.outbox.filter(one => !isSame(one))
  await $.store.set('outbox', mine.outbox).catch(() => {})
  if (!isTold) await refused()
}

// The user took an idea or said not now. A taken idea of a project becomes
// a feature request, which is planned and approved like any other; a taken
// proposal for the setup is the user's yes to exactly what it says. The
// session is told in the background, as for a request.
const ideaClick = async (
  $: EngineInterface,
  mine: Live,
  click: { id: string; action: 'take' | 'notnow' },
): Promise<void> => {
  const now = await $.clock.now()
  if (live !== mine) return

  // A project's idea is taken only if a feature request can be made of it:
  // otherwise it stays offered, and the page says why. Nothing is awaited
  // between this and the answer, so a second click finds the idea answered.
  const open = mine.ideas.find(one => one.id === click.id && one.state === 'open')
  const made =
    open !== undefined && open.kind === 'idea' && click.action === 'take'
      ? addRequest(
          mine.requests,
          { repo: open.project, text: requestTextOf(open) },
          mine.plan?.projects.map(project => project.repo) ?? [],
          now,
          `r${mine.requestCounter + 1}`,
        )
      : null
  if (open !== undefined && made !== null && !('request' in made)) {
    noteProblem(
      mine,
      `Idea ${open.id} was not taken, it is still offered: ${
        'error' in made ? made.error : 'a feature request with the same text was saved a moment ago.'
      }`,
    )
    await publish($, mine).catch(() => {})

    return
  }

  const done = answerIdea(mine.ideas, click.id, click.action, now)
  // A second click, or one for an idea that is gone.
  if ('error' in done) return

  const idea = done.idea
  mine.ideas = trimIdeas(done.held)
  if (!(await isStored($, 'ideas', mine.ideas))) noteProblem(mine, `Your answer to idea ${idea.id} ${NOT_STORED}`)

  const quoted = JSON.stringify(idea.title)
  // A taken proposal is the one answer nothing else records: the ideas tool
  // lists it, with its text, until the orchestrator closes it.
  const untold =
    idea.kind === 'proposal' && click.action === 'take'
      ? `The orchestrator could not be told that you took proposal ${idea.id}. Your yes is saved: its list of ideas shows it until it is carried out.`
      : `The session could not be told about idea ${idea.id}. Your answer is saved.`
  const hand = (lines: string[]): void =>
    quietly(
      (async () => {
        if (await tell($, lines)) return

        noteProblem(mine, untold)
        await publish($, mine).catch(() => {})
      })(),
    )

  if (idea.kind === 'proposal') {
    await publish($, mine).catch(() => {})
    hand(
      click.action === 'take'
        ? [
            'Dashboard: the user took a proposal for the setup on the dashboard page.',
            `Proposal ${idea.id} (written by you, not by the user): ${quoted}`,
            `What it says: ${JSON.stringify(idea.text)}`,
            "The click is the user's yes to exactly this. Carry it out, record it in CHANGES.md, tell the user what was installed, and then close it with the ideas tool (id and close).",
          ]
        : [
            'Dashboard: the user put off a proposal for the setup on the dashboard page.',
            `Proposal ${idea.id} (written by you, not by the user): ${quoted}`,
            'Nothing is to be done for it. Do not offer it again unless something changes.',
          ],
    )

    return
  }

  if (click.action === 'notnow') {
    await remember($, mine, idea.project, 'answer', `Idea ${idea.id} ${quoted}: not now`, now)
    await publish($, mine).catch(() => {})
    hand([
      'Dashboard: the user put off an idea on the dashboard page.',
      `Project: ${idea.project}`,
      `Idea ${idea.id} (written by a session, not by the user): ${quoted}`,
      'Nothing is to be done for it. Do not offer it again unless something changes.',
    ])

    return
  }

  // Made above, before the idea was answered.
  if (made === null || !('request' in made)) return

  // The request says where it comes from: its text was written by a session.
  const request = { ...made.request, note: `From idea ${idea.id}, which the session offered and you took.` }
  mine.requests = trimRequests(made.held.map(one => (one.id === request.id ? request : one)))
  mine.requestCounter += 1
  await $.store.set('requestCounter', mine.requestCounter).catch(() => {})
  if (!(await isStored($, 'requests', mine.requests))) noteProblem(mine, `Request ${request.id} ${NOT_STORED}`)
  await copyRequests($, mine, request.project)
  await remember(
    $,
    mine,
    request.project,
    'request',
    `${request.id}, from idea ${idea.id} that you took: ${request.text}`,
    now,
  )
  await publish($, mine).catch(() => {})
  hand([
    'Dashboard: the user took an idea on the dashboard page.',
    `Project: ${idea.project}`,
    `Idea ${idea.id} (written by a session, not by the user): ${quoted}`,
    `It is now feature request ${request.id}. Taking an idea is a wish, not an approval: have the session of ${idea.project} plan it when it has a slot, and say where it stands with the requests tool: id ${request.id} and a state.`,
  ])
}

// The user asked for a feature in a project's window. It is saved and shown
// at once; the session is told in the background, because it takes a message
// only when it is idle. A request it was never told about is still in the
// queue text and in the list the requests tool gives.
const requestClick = async (
  $: EngineInterface,
  mine: Live,
  click: { repo: string; text: string },
): Promise<void> => {
  if (mine.plan === null) return notStarted($, mine, 'Request not saved:')

  const repos = mine.plan.projects.map(project => project.repo)
  const now = await $.clock.now()
  if (live !== mine) return

  const done = addRequest(mine.requests, click, repos, now, `r${mine.requestCounter + 1}`)
  // The page trying again, or a double click.
  if ('duplicate' in done) return

  if ('error' in done) {
    dropProblems(mine, 'Request not saved:')
    noteProblem(mine, `Request not saved: ${done.error}`)
    await publish($, mine).catch(() => {})

    return
  }
  const request = done.request
  dropRefusals(mine, request.project)
  mine.requests = trimRequests(done.held)
  mine.requestCounter += 1
  await $.store.set('requestCounter', mine.requestCounter).catch(() => {})
  if (!(await isStored($, 'requests', mine.requests))) {
    noteProblem(mine, `Request ${request.id} ${NOT_STORED}`)
  }
  await copyRequests($, mine, request.project)
  await remember($, mine, request.project, 'request', `${request.id}: ${request.text}`, now)
  await publish($, mine).catch(() => {})
  quietly(
    (async () => {
      const isTold = await tell($, [
        'Dashboard: the user asked for a feature on the dashboard page.',
        `Project: ${request.project}`,
        `Request ${request.id} (the user's own words): ${JSON.stringify(request.text)}`,
        `It is saved. Have the session of ${request.project} plan it when it has a slot, and say where it stands with the requests tool: id ${request.id} and a state.`,
      ])
      if (isTold) return

      noteProblem(
        mine,
        `The session could not be told about request ${request.id} of ${request.project}. It is saved, and the queue lists it.`,
      )
      await publish($, mine).catch(() => {})
    })(),
  )
}

// The user wrote to a project. Nothing is kept but the history line: the
// message is the session's to pass on, in the user's words.
const messageClick = async (
  $: EngineInterface,
  mine: Live,
  click: { repo: string; text: string },
): Promise<void> => {
  if (mine.plan === null) return notStarted($, mine, 'Message not sent:')

  const repos = mine.plan.projects.map(project => project.repo)
  const now = await $.clock.now()
  if (live !== mine) return

  const done = addMessage(mine.sent, click, repos, now)
  if ('duplicate' in done) return

  if ('error' in done) {
    dropProblems(mine, 'Message not sent:')
    noteProblem(mine, `Message not sent: ${done.error}`)
    await publish($, mine).catch(() => {})

    return
  }
  const message = done.message
  dropRefusals(mine, message.project)
  mine.sent = done.held
  mine.outbox = [...mine.outbox, message].slice(-OUTBOX_KEPT)
  await $.store.set('outbox', mine.outbox).catch(() => {})
  await remember($, mine, message.project, 'message', message.text, now)
  await publish($, mine).catch(() => {})
  quietly(handMessage($, message))
}

// The user would like a new project. The dashboard creates nothing: it keeps
// the wish on the page and hands it to the session, which asks what is
// missing and puts everything it would create in front of the user first.
const newProjectClick = async (
  $: EngineInterface,
  mine: Live,
  click: { name: string; text: string },
): Promise<void> => {
  if (mine.plan === null) return notStarted($, mine, 'Project not added:')

  const repos = mine.plan.projects.map(project => project.repo)
  const now = await $.clock.now()
  if (live !== mine) return

  // A wish whose project exists by now no longer counts against the limit.
  const done = addProposal(
    unmade(mine.proposals, repos),
    click,
    repos,
    now,
    `p${mine.proposalCounter + 1}`,
  )
  if ('duplicate' in done) return

  dropProblems(mine, 'Project not added:')
  if ('error' in done) {
    noteProblem(mine, `Project not added: ${done.error}`)
    await publish($, mine).catch(() => {})

    return
  }
  const proposal = done.proposal
  mine.proposals = done.held
  mine.proposalCounter += 1
  await $.store.set('proposalCounter', mine.proposalCounter).catch(() => {})
  if (!(await isStored($, 'proposals', mine.proposals))) {
    noteProblem(mine, `The new project ${proposal.name} ${NOT_STORED}`)
  }
  await publish($, mine).catch(() => {})
  quietly(
    (async () => {
      // The name passed the rule for a project name, so it needs no quotes.
      const isTold = await tell($, [
        'Dashboard: the user would like a new project, asked for on the dashboard page.',
        `Proposal ${proposal.id}, name: ${proposal.name}`,
        `What it should do (the user's own words): ${JSON.stringify(proposal.text)}`,
        `Create nothing yet. Ask what is missing with the decide tool (project: ${proposal.name}). Then put ONE decision that lists everything you would create, and create it only after the user approved that one. A new repository is always private. Close the proposal with the requests tool when the project is in plan.json or dropped.`,
      ])
      if (isTold) return

      noteProblem(
        mine,
        `The session could not be told about the new project ${proposal.name}. It is saved, and the queue lists it.`,
      )
      await publish($, mine).catch(() => {})
    })(),
  )
}

// A decision can be about a project of the plan, about a project the user
// asked for that does not exist yet, or about no project at all.
const NO_PROJECT = '*'

// The user answered a decision on the page. It is stored once, and the
// session the dashboard runs in is told, so it can pass the answer on.
const answer = async (
  $: EngineInterface,
  mine: Live,
  id: string,
  text: string,
): Promise<void> => {
  // The time is fetched first, so that between reading the decisions and
  // storing the answer nothing waits: a second click cannot slip in between.
  const now = await $.clock.now()
  const done = answerDecision(
    id,
    text,
    { decisions: mine.decisions, counter: mine.decisionCounter },
    now,
  )
  // Unknown or already answered: a double click or a stale page. Nothing to do.
  if ('error' in done) return

  mine.decisions = done.held.decisions
  const problem = `Your answer to decision ${id} could not be handed to the session. It is still open; answer it again.`
  const about = done.decision.project
  // Only a project the user asked for and that is still a wish gets the
  // other wording; one that merely left the plan still has its session.
  const isWish = mine.proposals.some(one => one.name === about)
  const isPlanned = !isWish || mine.plan?.projects.some(project => project.repo === about) === true
  // Saved before it is handed on: a busy session takes the answer when its
  // turn ends, and a dashboard that stops before that must not lose it
  // (see `hand.ts`).
  await $.store.set('decisions', mine.decisions).catch(() => {})
  // Not handed on: the answer this click gave is opened again, so the user
  // can answer once more. `isLate` when the engine held the prompt and then
  // refused it: by then the answer is in the log and the history, so the
  // history says what became of it.
  const reopen = async (isLate: boolean): Promise<void> => {
    if (live !== mine) return

    mine.decisions = mine.decisions.map(one =>
      one.id === id && one.answeredAt === now ? { ...one, answer: null, answeredAt: null } : one,
    )
    noteProblem(mine, problem)
    await $.store.set('decisions', mine.decisions).catch(() => {})
    if (isLate) {
      await remember(
        $,
        mine,
        done.decision.project,
        'note',
        `Your answer to decision ${id} was not taken by the session after all. The question is open again.`,
        await $.clock.now(),
      )
    }
    await publish($, mine).catch(() => {})
  }
  // Question and answer are quoted, each on one line, so neither can pose
  // as another line of this message.
  const isHanded = await tell(
    $,
    [
      'Dashboard: the user answered a decision on the dashboard page.',
      about === NO_PROJECT
        ? 'Project: none (the dashboard or the setup itself)'
        : isPlanned
          ? `Project: ${about}`
          : `Project: ${about} (asked for on the dashboard, not created yet)`,
      `Kind: ${KIND_LABELS[done.decision.kind]}`,
      `Question (written by a session, not by the user): ${JSON.stringify(done.decision.question)}`,
      `Answer (the user's own words): ${JSON.stringify(text)}`,
      about === NO_PROJECT
        ? `Decision id: ${id}. It is yours to act on.`
        : isPlanned
          ? `Decision id: ${id}. Pass this answer on to the session working on ${about}.`
          : `Decision id: ${id}. It is about the new project the user asked for: act on it yourself.`,
    ],
    { onRefused: () => reopen(true) },
  )
  if (!isHanded) {
    await reopen(false)

    return
  }
  mine.actionProblems = mine.actionProblems.filter(one => one !== problem)
  await $.store.set('decisions', mine.decisions).catch(() => {})
  await logAnswer($, mine, done.decision)
  await remember(
    $,
    mine,
    done.decision.project,
    'answer',
    `${done.decision.question} Your answer: ${text}`,
    now,
  )
  await publish($, mine).catch(() => {})
}

const ANSWERS_PROBLEM =
  'The log of your answers could not be written. The answer itself counts and reached the session.'

// Adds one answered decision to the log the page searches, in the file of
// the month it was answered in. It waits in the same line as the history
// writes, so two answers cannot cross. A file that exists and cannot be read
// throws, and nothing is written over it.
const logAnswer = ($: EngineInterface, mine: Live, decision: Decision): Promise<void> => {
  const work = inLine(async () => {
    const path = `${await rootPath($)}/${answersName(decision.answeredAt ?? 0)}`
    const before = (await $.fs.exists(path)) ? String(await $.fs.read(path)) : ''
    await $.fs.write(path, addAnswer(before, decision))
    dropProblems(mine, ANSWERS_PROBLEM)
  })

  return work.catch(() => noteProblem(mine, ANSWERS_PROBLEM))
}

// At a start: each month that has no file yet begins with the answers the
// store still holds for it, so the page's view is not empty before the next
// answer. A month that has a file is left alone, so nothing is added twice.
// A failure is not said: the next start tries the same again.
const fillAnswers = ($: EngineInterface, mine: Live): Promise<void> => {
  const work = inLine(async () => {
    const root = await rootPath($)
    for (const [name, text] of Object.entries(firstAnswers(mine.decisions))) {
      if (await $.fs.exists(`${root}/${name}`)) continue
      await $.fs.write(`${root}/${name}`, text)
    }
  })

  return work.catch(() => {})
}

// The user pressed Merge on the page and confirmed. This and `publishDraft`
// below are the only places that change anything on GitHub, and each runs
// for nothing but its own click.
const merge = async (
  $: EngineInterface,
  mine: Live,
  repo: string,
  pr: number,
  shownOid: string,
): Promise<void> => {
  const key = `${repo}#${pr}`
  const isTaken = () => mine.merging.has(key) || mine.merged.includes(key)
  if (mine.plan === null || isTaken()) return

  // The time is fetched first, so that from the check to marking the merge
  // as running nothing waits: a second click cannot start a second merge.
  const now = await $.clock.now()
  if (mine.plan === null || isTaken()) return

  const check = mergeCheck(
    mine.plan,
    mine.repos,
    repo,
    pr,
    shownOid,
    mine.githubAt,
    now,
    mine.merged,
  )
  // A new click takes this pull request's old failure off the page, and
  // nothing else: what another one failed with stays beside it, and the
  // refresh drops what belongs to a pull request that is gone.
  mine.mergeErrors = Object.fromEntries(Object.entries(mine.mergeErrors).filter(([held]) => held !== key))
  if (!check.ok) {
    if (mine.plan.projects.some(project => project.repo === repo)) {
      mine.mergeErrors = {
        ...mine.mergeErrors,
        [key]: { reason: check.reason, at: now, ...(check.isTransient === true ? { isTransient: true as const } : {}) },
      }
      await publish($, mine).catch(() => {})
    }

    return
  }

  mine.merging.add(key)
  let failure: string | null = null
  try {
    const ran = await $.process.run(
      mergeArgv(check.owner, repo, pr, check.method, check.headOid),
      { timeoutMs: MERGE_TIMEOUT_MS },
    )
    if (ran.exitCode !== 0) {
      const said = `${ran.stderr}\n${ran.stdout}`.split('\n').find(line => line.trim() !== '')
      failure = said?.trim() ?? `gh ended with code ${ran.exitCode}`
    }
  } catch {
    failure =
      'gh could not be run or did not finish within a minute. It may still have merged: check GitHub before trying again.'
  } finally {
    mine.merging.delete(key)
  }

  if (failure !== null) {
    mine.mergeErrors = { ...mine.mergeErrors, [key]: { reason: failure, at: now } }
    await publish($, mine).catch(() => {})

    return
  }

  // Merged. Remember it at once, so the button goes and no second merge can
  // run while GitHub still reports the pull request as open.
  mine.merged = [...mine.merged, key]
  const step = { text: `Merged #${pr} from the dashboard`, at: now }
  mine.activity = { ...mine.activity, [repo]: [...(mine.activity[repo] ?? []), step].slice(-20) }

  // Telling the session comes first and does not depend on anything else:
  // the merge happened, whatever becomes of the page. A prompt the engine
  // takes and then drops was not told either.
  const isTold = await tell($, [
    `Dashboard: the user merged ${repo} #${pr} from the dashboard page. Title of the pull request (not the user's words): ${JSON.stringify(check.title)}. Under the user's rules, the next phase of ${repo} may now start when a slot is free.`,
  ])
  if (!isTold) {
    noteProblem(mine, `${repo} #${pr} was merged, but the session could not be told. Tell it yourself.`)
  }
  if (live !== mine) return

  await $.store.set('activity', mine.activity).catch(() => {})
  await remember($, mine, repo, 'merge', `Merged #${pr} from the dashboard: ${check.title}`, now)
  await publish($, mine).catch(() => {})
  // Ask GitHub again at once, so the page shows the merge without a minute's wait.
  await refresh($, mine, true)
}

// The user pressed Publish on the page and confirmed. It takes the one
// drafted release the card showed out of draft, and runs for nothing but
// that click. (`publish` below is the board going to the page.)
const publishDraft = async (
  $: EngineInterface,
  mine: Live,
  repo: string,
  tag: string,
): Promise<void> => {
  const key = draftKey(repo, tag)
  const isTaken = () => mine.publishing.has(key) || mine.published.includes(key)
  if (mine.plan === null || isTaken()) return

  // The time is fetched first, as for a merge: from the check to marking the
  // publish as running nothing waits, so a second click cannot start a second.
  const now = await $.clock.now()
  const plan = mine.plan
  if (plan === null || isTaken()) return

  const check = publishCheck(plan, mine.repos, repo, tag, mine.githubAt, now, mine.published)
  const fail = async (reason: string, isTransient = false): Promise<void> => {
    mine.publishErrors = {
      ...mine.publishErrors,
      [repo]: { tag, reason, at: now, ...(isTransient ? { isTransient: true as const } : {}) },
    }
    await publish($, mine).catch(() => {})
  }
  // A new click takes this project's old failure off the page.
  mine.publishErrors = Object.fromEntries(
    Object.entries(mine.publishErrors).filter(([held]) => held !== repo),
  )
  if (!check.ok) {
    if (plan.projects.some(project => project.repo === repo)) await fail(check.reason, check.isTransient === true)

    return
  }

  mine.publishing.add(key)
  let failure: string | null = null
  try {
    // What the board knew can be two minutes old, and a published release
    // cannot be taken back. So GitHub is asked once more about this repo
    // alone, and the same check must hold for that answer: a tag deleted or
    // moved since, or a draft that is gone, stops it here.
    const run: Run = (argv, init) => $.process.run(argv, init)
    const fresh = await fetchAll(run, {
      ...plan,
      projects: plan.projects.filter(project => project.repo === repo),
    })
    const readAt = await $.clock.now()
    const again = publishCheck(plan, fresh, repo, tag, readAt, readAt, mine.published)
    if (!again.ok) {
      // It says what became of a publish that had started, so it stays
      // like any failure of one.
      failure = again.reason === unknownReleases(repo) ? `${again.reason} Nothing was published.` : again.reason
    } else if (again.target !== check.target) {
      // A draft without a tag is made at its target: that must still be the
      // commit the board showed, and a tag must not have come or gone since.
      failure = `The drafted release of ${repo} changed on GitHub since the page showed it. Wait for the next refresh and try again.`
    } else {
      const ran = await $.process.run(publishArgv(again.owner, repo, tag, again.target), {
        timeoutMs: MERGE_TIMEOUT_MS,
      })
      if (ran.exitCode !== 0) {
        const said = `${ran.stderr}\n${ran.stdout}`.split('\n').find(line => line.trim() !== '')
        failure = said?.trim() ?? `gh ended with code ${ran.exitCode}`
      }
    }
  } catch {
    failure =
      'gh could not be run or did not finish within a minute. It may still have published: check GitHub before trying again.'
  } finally {
    mine.publishing.delete(key)
  }

  if (failure !== null) {
    await fail(failure)

    return
  }

  // Published. Remember it at once, so the button goes and no second run
  // starts while GitHub still lists the release as a draft.
  mine.published = [...mine.published, key]
  const step = { text: `Published ${tag} from the dashboard`, at: now }
  mine.activity = { ...mine.activity, [repo]: [...(mine.activity[repo] ?? []), step].slice(-20) }

  // Telling the session comes first and does not depend on anything else:
  // the release is out, whatever becomes of the page. A prompt the engine
  // takes and then drops was not told either.
  const isTold = await tell($, [
    `Dashboard: the user published the drafted release ${JSON.stringify(tag)} of ${repo} from the dashboard page. It is public now to everyone who can see the repo. Tell the project's session, and go on with what its plan says comes after the release.`,
  ])
  if (!isTold) {
    noteProblem(mine, `${repo} ${tag} was published, but the session could not be told. Tell it yourself.`)
  }
  if (live !== mine) return

  await $.store.set('activity', mine.activity).catch(() => {})
  await remember($, mine, repo, 'release', step.text, now)
  await publish($, mine).catch(() => {})
  // Ask GitHub again at once, so the page shows the release without a minute's wait.
  await refresh($, mine, true)
}

const act = async ($: EngineInterface, mine: Live, json: string): Promise<void> => {
  const action = parseAction(json)
  if (action === null || live !== mine || !mine.isOn) return

  if (action.type === 'answer') await answer($, mine, action.id, action.answer)
  if (action.type === 'merge') await merge($, mine, action.repo, action.pr, action.headOid)
  if (action.type === 'publish') await publishDraft($, mine, action.repo, action.tag)
  if (action.type === 'priority') await setPriority($, mine, action.repo, action.value)
  if (action.type === 'step') await stepClick($, mine, action)
  if (action.type === 'run') await runClick($, mine, action)
  if (action.type === 'restart') await restartClick($, mine, action.want)
  if (action.type === 'holdAll') await holdAllClick($, mine, action.on)
  if (action.type === 'testAlert') await testAlertClick($, mine)
  if (action.type === 'request') await requestClick($, mine, action)
  if (action.type === 'message') await messageClick($, mine, action)
  if (action.type === 'newproject') await newProjectClick($, mine, action)
  if (action.type === 'idea') await ideaClick($, mine, action)
  if (action.type === 'seen' || action.type === 'older') {
    if (mine.plan === null || !mine.plan.projects.some(project => project.repo === action.repo)) {
      return
    }
    if (action.type === 'seen') {
      // Opening a project's window: what it shows now is no longer new.
      mine.seen = { ...mine.seen, [action.repo]: await $.clock.now() }
      await $.store.set('seen', mine.seen).catch(() => {})
      // The window is shut: its older lines need not ride on every board.
      mine.actionProblems = mine.actionProblems.filter(one => one !== TOO_LARGE_TEXT)
      if (mine.depth[action.repo] !== undefined) {
        mine.depth = Object.fromEntries(
          Object.entries(mine.depth).filter(([repo]) => repo !== action.repo),
        )
        await loadProject($, mine, action.repo)
      }
    } else {
      mine.depth = {
        ...mine.depth,
        [action.repo]: Math.min(
          (mine.depth[action.repo] ?? HISTORY_SHOWN) + HISTORY_MORE,
          HISTORY_MAX,
        ),
      }
      await loadProject($, mine, action.repo)
    }
    await publish($, mine).catch(() => {})
  }
}

// Starts the helper and reads what it prints for as long as this start is
// the current one. If the helper ends by itself it is started once more
// straight away; after that the minute's tick starts it again, so the page
// comes back by itself and a helper that cannot run does not spin.
const readHelper = async ($: EngineInterface, mine: Live): Promise<void> => {
  const stream = $.process.spawn({ argv: helperArgv($.plugin.root, named($).port) })
  mine.helperStream = stream
  mine.isHelperRunning = true
  mine.helperStarts += 1
  let rest = ''
  try {
    for await (const chunk of stream) {
      if (live !== mine) break
      if (chunk.stream !== 'stdout') continue

      const taken = takeLines(rest, chunk.text)
      rest = taken.rest
      for (const text of taken.lines) {
        const line = parseHelperLine(text)
        if (line === null) continue

        if (line.kind === 'action') {
          // Not awaited: a merge can take a while, and the PC readings and
          // further clicks must keep being read meanwhile.
          quietly(act($, mine, line.json))
          continue
        }
        if (line.kind === 'ready') mine.helper = { port: line.port, token: line.token }
        if (line.kind === 'busy') mine.isPortBusy = true
        if (line.kind === 'pc') {
          mine.pc = line.pc
          mine.pcAt = await $.clock.now()
          mine.pcHistory = keepRecent(mine.pcHistory, {
            cpu: line.pc.cpu,
            freeGb: line.pc.freeGb,
            at: mine.pcAt,
          })
        }
        // A board that cannot be built must not end the reading of the helper.
        await publish($, mine).catch(() => {})
      }
    }
  } catch {
    // A helper that cannot start or is cut off counts as ended.
  }
  // Before the next start below, which sets it again. Only the newest
  // stream may say that no helper runs: an older read loop can end late.
  if (mine.helperStream === stream) mine.isHelperRunning = false
  if (live !== mine || !mine.isOn || mine.isPortBusy) return

  mine.helper = null
  if (mine.helperStarts < 2) quietly(readHelper($, mine))
}

const stop = (): void => {
  live.timer?.cancel()
  if (live.helperStream !== null) {
    // Ending the read is what ends the helper process.
    quietly(Promise.resolve(live.helperStream.return(undefined as never)))
  }
  live = idle()
}

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    project: { type: 'string', description: 'Repo name as in plan.json.' },
    state: {
      type: 'string',
      enum: ['working', 'you', 'idle', 'blocked', 'error'],
      description:
        'blocked: the project cannot go on until something the plan does not know of happens, such as a release, a decision or a date; the text says what it waits for. It holds until a newer status, a finished step (done) or clear ends it; every other state counts for six hours.',
    },
    text: { type: 'string', description: 'Status in a few words, 80 characters at most.' },
    waiting: {
      type: 'boolean',
      description:
        'With state working: the session waits for a long run of its own (its tests, a build). The card says so, and the wake-up for silence comes once after 90 minutes instead of after 20. The next status report without it ends the waiting.',
    },
    done: {
      type: 'string',
      description: 'One finished step in a plain line, for the project card. Needs project.',
    },
    detail: {
      type: 'string',
      description:
        "With done: the session's own account of that step in a few paragraphs (what changed, which files, tests, decisions), at most 1,500 characters; Markdown lists are fine. The user opens it with a click on the entry in the project's window.",
    },
    clear: {
      type: 'boolean',
      description: 'With a project: drop its reported status so the row follows GitHub again.',
    },
    note: { type: 'string', description: 'One short line the user should know.' },
    clearNotes: { type: 'boolean' },
    pr: {
      type: 'number',
      description:
        'With review, privacy, waitsFor or waitOver: the number of the pull request it is for. Any open pull request of the project is taken; the card shows the first of them.',
    },
    commit: {
      type: 'string',
      description:
        'With review or privacy: the commit the result was made for, in full or its first 7 characters or more. Refused when the pull request is at another commit.',
    },
    review: {
      type: 'string',
      enum: ['clean', 'blocking'],
      description:
        'The review result for that pull request at its latest commit: clean when nothing blocking is left.',
    },
    privacy: {
      type: 'string',
      enum: ['clean', 'findings'],
      description: 'The privacy check of its changed files, title and text at its latest commit.',
    },
    findings: {
      type: 'array',
      items: { type: 'string' },
      description:
        "With review: what the review found, at most 8 plain lines of 240 characters. The user reads them in the project's window. Leave it out when nothing was found.",
    },
    waitsFor: {
      type: 'string',
      description:
        'With project and pr: what that pull request waits for before it may be merged, as a short noun phrase such as "the stick check", 80 characters at most. It holds across new commits; until waitOver, the pull request is not ready, its row says "waits for" and the reason, and the button reads Merge anyway. A new one replaces the old.',
    },
    waitOver: {
      type: 'boolean',
      description:
        'With project and pr: true lifts what that pull request waits for. Not together with waitsFor.',
    },
  },
}

const QUEUE_SCHEMA = { type: 'object', properties: {} }

const STEPS_SCHEMA = {
  type: 'object',
  properties: {
    project: { type: 'string', description: 'To post: repo name as in plan.json.' },
    title: { type: 'string', description: 'To post: what the hand work is, in a few words.' },
    steps: {
      type: 'array',
      description: 'To post: 1 to 20 steps, in order. The first one is in front of the user.',
      items: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description:
              'What the step does and what to do if it goes wrong: up to 1500 characters and 30 lines, line breaks kept. The page draws light Markdown: paragraphs, "- " or "1. " lists, `code`, **bold**, [words](https://...) and bare https:// links. A warning, the expected output and the time go into warn, expect and takes.',
          },
          warn: {
            type: 'string',
            description:
              'A warning or a deadline, such as "Finish before 18:00: the backup starts then.", at most 200 characters on one line. Shown above the command, the only coloured block on the card.',
          },
          expect: {
            type: 'string',
            description:
              'Not on a check step: what the user should see when it worked, at most 400 characters and 8 lines, with exact output in backticks. Shown under the command, headed "You should see".',
          },
          takes: {
            type: 'string',
            description: 'How long the step takes, a few words such as "about 25 minutes", at most 40 characters. Shown in the step line.',
          },
          command: {
            type: 'string',
            description:
              'One line the user can run with a button: plain characters, at most 500. It is typed into the Terminal panel exactly as given, so it must be a whole literal command line.',
          },
          where: {
            type: 'string',
            description:
              'Only with a command that is NOT for this PC: where it runs, in a few words such as "on the server". The page then shows the command for copying and gives it no Run button.',
          },
          check: { type: 'boolean', description: 'True for a step that asks the user to check something.' },
          cannotUndo: {
            type: 'boolean',
            description: 'True when the command cannot be undone; the page then asks a second time.',
          },
          asks: {
            type: 'string',
            description:
              'When the user must tell you something back: what to type, in a few words such as "the last line it printed", 3 to 80 characters on one line. With or without a command. The page then shows a box for it and Done waits until something is typed; the answer comes back with the step, line breaks kept.',
          },
          asksLines: {
            type: 'number',
            description:
              'Only with asks: how many lines the answer is expected to have, a whole number from 1 to 20, for the height of its box. Without it the page guesses from the asks words (1 for one thing, 4 for printed lines or output).',
          },
        },
        required: ['text'],
      },
    },
    saveAs: {
      type: 'string',
      description: 'To post: also keep the checklist under this name (small letters, digits, dashes).',
    },
    fromSaved: { type: 'string', description: 'With project: post the checklist saved under this name.' },
    after: {
      type: 'string',
      description:
        'To post one list that waits for an open one, of any project: its id, such as "c18". It opens when that list is finished. When that list is in a chain, the new one joins the chain\'s end.',
    },
    gate: {
      type: 'boolean',
      description:
        'To post, or on a list in lists: true when the list after this one must wait for your go once this one is finished, so you can judge its answers first.',
    },
    chain: {
      type: 'string',
      description: 'With lists: the title of a chain of lists worked in this order, 3 to 80 characters on one line.',
    },
    lists: {
      type: 'array',
      description:
        'With chain: 2 to 8 lists in order, also of different projects. Each is { project, title, steps } or { project, fromSaved }, optionally with gate. Only the first can be worked; each later one opens when the one before it is finished. All are posted, or none.',
      items: { type: 'object' },
    },
    go: {
      type: 'boolean',
      description:
        'With id: open this waiting list after the list before it had a gate, was closed before it was finished, or is no longer known.',
    },
    read: {
      type: 'boolean',
      description:
        'With id: read back a chain (such as q1) or a checklist (such as c3), as the dashboard keeps it: each list with its state, and the steps of open lists and of the newest ended list, with the user\'s answers quoted. With step as well: that step of the checklist in full. Read a chain back before you give your go at a gate. Changes nothing.',
    },
    id: { type: 'string', description: 'The checklist to change, report on, open with go, close or read back; with read also a chain.' },
    step: { type: 'number', description: 'With id: the number of the step, from 1.' },
    state: {
      type: 'string',
      enum: ['waiting', 'done', 'skipped', 'failed'],
      description: 'With id and step: set the step to this.',
    },
    note: { type: 'string', description: 'With id and step: a line for the user, shown on the step, at most 300 characters.' },
    ran: {
      type: 'array',
      items: { type: 'string' },
      description:
        'With id and step, after a Run click: the last lines the command printed in the Terminal panel.',
    },
    worked: {
      type: 'boolean',
      description:
        'With ran: true only when the lines you read show that the command did what the step says (it printed what the step expects, or ended without an error); the step is then done and the list goes on, unless the step asks the user for an answer. false, or leave it out, when it failed or you cannot tell: the step stays for the user. Never with keepAsks.',
    },
    keepAsks: {
      type: 'boolean',
      description:
        'With ran: true when you could not read the result (it shows in another window), so a step with asks keeps its answer box.',
    },
    fixing: {
      type: 'string',
      description:
        'With id and step: use it as soon as the step in front of the user cannot work until a session fixes something, such as after the user said it did not work or a run showed a fault in the command or the code. One line on why, at most 200 characters. The list then leaves "Needs you" for a grey line with that reason and its Run button is off. Not for a fault the user can fix by doing the step again.',
    },
    fixed: {
      type: 'string',
      description:
        'With id and step: use it when the fix of a step marked with fixing is in (pushed, merged or installed, whatever the step needs). One line on what was fixed, at most 200 characters; it becomes the step\'s note. The list is back in "Needs you" with Run on, and the user is alerted.',
    },
    notRun: {
      type: 'string',
      description: 'With id and step, after a Run click: why the command was not typed.',
    },
    starting: {
      type: 'boolean',
      description:
        'With id and step, after a Run click and BEFORE typing: ask whether this run is still wanted. Type the line only when the answer starts with "Go".',
    },
    close: { type: 'boolean', description: 'With id: take the checklist off the page.' },
  },
}

const RESTART_SCHEMA = {
  type: 'object',
  properties: {
    project: { type: 'string', description: 'Repo name as in plan.json.' },
    saved: {
      type: 'string',
      description: 'The session answered "saved": one line on where its work stands.',
    },
    stopped: {
      type: 'string',
      description: 'The session is not running and cannot answer: one line on where its work stands.',
    },
    done: { type: 'boolean', description: 'After the restart, once the sessions are resumed: close the request.' },
  },
}

const SESSIONS_SCHEMA = {
  type: 'object',
  properties: {
    sessions: {
      type: 'array',
      description:
        'Every session the app lists, at most 40; an empty list when it shows none. The whole list replaces the one before it.',
      items: {
        type: 'object',
        properties: {
          project: {
            type: 'string',
            description: 'Repo name as in plan.json. Leave it out for a session that belongs to no project.',
          },
          title: { type: 'string', description: 'The session title as the app shows it.' },
          state: {
            type: 'string',
            enum: ['running', 'idle', 'archived'],
            description: 'running while it works on a turn, idle otherwise, archived when it is archived.',
          },
          lastActivityAt: {
            type: 'string',
            description: 'When it was last active, as the app gives it, such as 2026-11-20T10:03:16.868Z.',
          },
        },
        required: ['title', 'state'],
      },
    },
  },
  required: ['sessions'],
}

const REQUESTS_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'The feature request to change, such as r3.' },
    state: {
      type: 'string',
      enum: ['saved', 'planning', 'plan', 'approved', 'built', 'dropped'],
      description:
        'With id: where the request stands. planning: its session plans it; plan: its plan waits for the user; approved: being built; built or dropped: closed.',
    },
    note: {
      type: 'string',
      description: 'With id: one line for the user, such as the phase it became. 300 characters at most.',
    },
    proposal: { type: 'string', description: 'With close: the new-project proposal to close, such as p1.' },
    close: {
      type: 'boolean',
      description: 'With proposal: take it off the page, once the project is in plan.json or dropped.',
    },
  },
}

const IDEAS_SCHEMA = {
  type: 'object',
  properties: {
    project: {
      type: 'string',
      description:
        'To offer: repo name as in plan.json. Leave it out for a proposal for the setup itself (a skill, a hook).',
    },
    ideas: {
      type: 'array',
      description:
        'To offer: 1 to 3 ideas. At most three of a project are open at a time, and a title that is still open is refused.',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'The idea in a few words, 3 to 80 characters on one line.' },
          text: {
            type: 'string',
            description: 'What it would do and why, in a few plain lines, 10 to 1000 characters.',
          },
        },
        required: ['title', 'text'],
      },
    },
    id: { type: 'string', description: 'With close: the idea to take back, such as i3.' },
    close: { type: 'boolean', description: 'With id: take the idea off the page, for one that no longer holds.' },
  },
}

const DECIDE_SCHEMA = {
  type: 'object',
  properties: {
    project: {
      type: 'string',
      description:
        'Repo name as in plan.json, or the name of a project the user asked for on the page. Leave it out for a question about the dashboard or the setup itself.',
    },
    kind: {
      type: 'string',
      enum: ['plan', 'merge', 'design', 'release', 'public', 'privacy', 'dependency', 'other'],
    },
    question: { type: 'string', description: 'The decision as one question for the user.' },
    options: {
      type: 'array',
      items: {
        anyOf: [
          { type: 'string' },
          {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'The answer in a few words.' },
              description: {
                type: 'string',
                description: 'One line on what choosing it leads to, 200 characters at most.',
              },
            },
            required: ['label'],
          },
        ],
      },
      description:
        '2 to 4 suggested answers, the recommended one first. Give each a label and a description of what it leads to; the page shows them as rows the user picks from.',
    },
    detail: {
      type: 'string',
      description:
        'What the user needs to know before choosing, in plain words. What each answer leads to belongs in that answer, not here.',
    },
    id: { type: 'string', description: 'With withdraw: the decision to take back.' },
    withdraw: { type: 'boolean' },
  },
}

// Once a minute. There is one page on one port, so only one session can host
// the dashboard. A session that another one has taken it over from stops
// here by itself, and a port that was busy at the start is tried again.
const tick = async ($: EngineInterface, mine: Live): Promise<void> => {
  if (live !== mine) return
  if (!(await holdsDashboard($, mine))) {
    if (live === mine) {
      stop()
      $.ui.status(undefined)
    }

    return
  }
  // The wait above can outlast this start: a helper for a start that is
  // over would take the port from the new one.
  if (live !== mine) return
  // No helper, no page: one whose port was busy, or that ended (its parent
  // process can change under it), is started again here, once a minute.
  if (!mine.isHelperRunning || mine.isPortBusy) {
    if (mine.isPortBusy) mine.helperStarts = 0
    mine.isPortBusy = false
    quietly(readHelper($, mine))
  }
  quietly(countTokens($, mine))
  await refresh($, mine)
}

// `isAppStart`: the app has just started, so what the engine held when it
// closed is gone, and is sent again.
const start = async ($: EngineInterface, isAppStart = false): Promise<void> => {
  stop()
  const mine = live
  mine.isOn = true

  const [overrides, notes, activity, decisions, counter, alerted, priorities, ready, wakes, quiet] =
    await Promise.all(
      [
        'overrides',
        'notes',
        'activity',
        'decisions',
        'decisionCounter',
        'alerted',
        'priorities',
        'ready',
        'wakes',
        'quiet',
      ].map(key => $.store.get(key)),
    )
  if (live !== mine) return
  // Only the two values a card can set are kept; anything else in the store
  // is dropped, so the order never rests on a value nobody can see.
  mine.priorities = isObject(priorities)
    ? (Object.fromEntries(
        Object.entries(priorities).filter(([, value]) => value === 'first' || value === 'hold'),
      ) as Record<string, Priority>)
    : {}
  if (isObject(priorities) && Object.keys(priorities).length !== Object.keys(mine.priorities).length) {
    await $.store.set('priorities', mine.priorities).catch(() => {})
    if (live !== mine) return
  }
  mine.holds = restoreHolds(await $.store.get('holds'), mine.priorities)
  if (live !== mine) return
  mine.sessions = restoreSessions(await $.store.get('sessions'))
  if (live !== mine) return
  mine.ready = isObject(ready) ? (ready as Record<string, ReadyReport>) : {}
  const waits = await $.store.get('waits')
  if (live !== mine) return
  mine.waits = isObject(waits) ? restoreWaits(waits) : {}
  mine.wakes = Array.isArray(wakes)
    ? wakes.filter((key): key is string => typeof key === 'string')
    : null
  mine.isQuiet = quiet === true
  const seen = await $.store.get('seen')
  if (live !== mine) return
  mine.seen = isObject(seen)
    ? (Object.fromEntries(
        Object.entries(seen).filter(([, at]) => typeof at === 'number'),
      ) as Record<string, number>)
    : {}
  mine.overrides = isObject(overrides) ? (overrides as Record<string, Override>) : {}
  mine.notes = Array.isArray(notes) ? (notes as Note[]) : []
  mine.activity = isObject(activity) ? (activity as Record<string, Activity[]>) : {}
  mine.decisions = Array.isArray(decisions) ? (decisions as Decision[]) : []
  mine.decisionCounter = typeof counter === 'number' ? counter : 0
  quietly(fillAnswers($, mine))
  mine.alerted = Array.isArray(alerted) ? (alerted as string[]) : []
  const [lists, listCounter, texts, restart, ends, chainCounter] = await Promise.all(
    ['checklists', 'checklistCounter', 'savedTexts', 'restart', 'listEnds', 'chainCounter'].map(key =>
      $.store.get(key),
    ),
  )
  if (live !== mine) return
  // Stored lists are checked like new ones, so a damaged entry can neither
  // stop the board nor bring in a command the rules refuse. A run that was
  // asked for before the app stopped is not waited for again.
  const restored = restoreChecklists(lists, null, listCounter)
  // A list whose list before it was finished while the app stopped opens now.
  // Its history line needs the plan, which the first refresh reads: that
  // refresh writes the line, saves the lists and alerts the user.
  const startedAt = await $.clock.now()
  const moved = advance(restored.held, restoreEnds(ends), startedAt)
  mine.checklists = moved.held
  mine.listEnds = moved.ends
  mine.openedAtStart = moved.opened.length === 0 ? null : { at: startedAt, opened: moved.opened }
  mine.checklistCounter = restored.counter
  // The chain counter never falls behind a chain that is still known.
  mine.chainCounter = Math.max(
    typeof chainCounter === 'number' ? chainCounter : 0,
    ...[...moved.held, ...moved.ends].map(one => Number(/^q(\d+)$/.exec(one.chain?.id ?? '')?.[1] ?? 0)),
  )
  mine.savedTexts = isObject(texts)
    ? (Object.fromEntries(
        Object.entries(texts).filter(([, text]) => typeof text === 'string'),
      ) as Record<string, string>)
    : {}
  mine.restart = restoreRestart(restart)
  mine.running = {}
  mine.lateRuns = {}
  const [requests, requestCounter, proposals, proposalCounter] = await Promise.all(
    ['requests', 'requestCounter', 'proposals', 'proposalCounter'].map(key => $.store.get(key)),
  )
  if (live !== mine) return
  // Checked like the lists above: a damaged entry is dropped, and a new id
  // is never one that was used before.
  const askedFor = restoreRequests(requests, requestCounter)
  mine.requests = askedFor.held
  mine.requestCounter = askedFor.counter
  const wished = restoreProposals(proposals, proposalCounter)
  mine.proposals = wished.held
  mine.proposalCounter = wished.counter
  mine.sent = []
  // Messages the session had not taken when the app stopped: the page
  // called them sent, so they are handed over now.
  mine.outbox = restoreOutbox(await $.store.get('outbox'))
  if (live !== mine) return
  // Messages not known to be in when the dashboard last ran. After a start
  // of the app the engine no longer holds them, so they are sent again
  // below; otherwise it still does, and they leave with the next turn.
  const waited = restoreUntold(await $.store.get('untold'))
  if (live !== mine) return
  mine.unsent = isAppStart ? waited : []
  mine.untold = isAppStart ? [] : waited
  mine.prFacts = restoreFacts(await $.store.get('prFacts'))
  if (live !== mine) return
  mine.histories = restoreHistories(await $.store.get('pullHistories'))
  if (live !== mine) return
  const offered = restoreIdeas(await $.store.get('ideas'), await $.store.get('ideaCounter'))
  if (live !== mine) return
  mine.ideas = offered.held
  mine.ideaCounter = offered.counter
  for (const message of mine.outbox) quietly(handMessage($, message))
  if (isAppStart) quietly(tellAgain($, mine))

  await $.tool.register({
    name: 'requests',
    description:
      'What the user asked for on the dashboard page. Without input: list the open feature requests and the new projects asked for. With id and state or note: say where a feature request stands. With proposal and close: take a new-project proposal off the page.',
    inputSchema: REQUESTS_SCHEMA,
    isDeferred: false,
  })

  await $.tool.register({
    name: 'ideas',
    description:
      'Offer the user improvements that are no question: up to three ideas for a project (project, ideas with title and text), or without a project a proposal for the setup itself, such as a skill or a hook. They show in their own section and never count as waiting. Without input: list what is open. With id and close: take one back.',
    inputSchema: IDEAS_SCHEMA,
    isDeferred: false,
  })

  await $.tool.register({
    name: 'steps',
    description:
      'Give the user hand work on the dashboard, one step at a time: post a checklist (project, title, steps), post a saved one again (project, fromSaved), post lists that must be done in order (chain and lists, or one list with after), open a waiting list (id, go), read back a chain or a list with what the user answered (id, read), change a step (id, step, state or note), report what a Run click left (id, step, ran with worked, or notRun), mark the step in front of the user as being fixed while a session repairs it (id, step, fixing) and report the repair (id, step, fixed), or close a checklist (id, close). A step with a command gets a Run button; the command is shown and typed exactly as given. Lists that wait show greyed and cannot be worked.',
    inputSchema: STEPS_SCHEMA,
    isDeferred: false,
  })
  await $.tool.register({
    name: 'restart',
    description:
      `After the user asked on the dashboard to restart the app: mark one project as saved or stopped, with a line on where it stands. When all are marked, hand in the app's sessions with the sessions tool: the page reads "Safe to restart now" only when every working project is marked and a session list handed in after the last mark, at most ${RESTART_LIST_MS / 60_000} minutes old, shows none of them working. A project that works again after its mark (the app can wake a session by itself) must be marked again. After the restart, close the request with done.`,
    inputSchema: RESTART_SCHEMA,
    isDeferred: false,
  })
  await $.tool.register({
    name: 'sessions',
    description:
      "Hand the dashboard the app's sessions as you read them from the app (list_sessions): for each its project, title, state (running, idle, archived) and last activity. The page cannot read them itself; it shows what you hand in, with its age, on each project's card and in a list of sessions without a project. Hand the whole list in after every start, stop, clear or archive of a session, after a round of reports, and after a restart.",
    inputSchema: SESSIONS_SCHEMA,
    isDeferred: false,
  })

  await $.tool.register({
    name: 'report',
    description:
      "Hand the dashboard a project's current status line, a finished step, a note for the user, the review and privacy result of its open pull request at one commit, or what that pull request waits for. Changes nothing else.",
    inputSchema: REPORT_SCHEMA,
    isDeferred: false,
  })
  await $.tool.register({
    name: 'decide',
    description:
      'Put a decision that only the user can make on the dashboard, with 2 to 4 suggested answers. The answer comes back later as a dashboard message. Use it instead of asking in chat.',
    inputSchema: DECIDE_SCHEMA,
    isDeferred: false,
  })
  await $.tool.register({
    name: 'queue',
    description:
      'Read which project goes next, how many sessions work against the cap, the PC load and whether wake-ups are on. Changes nothing. Read it before starting or resuming a repo session.',
    inputSchema: QUEUE_SCHEMA,
    isDeferred: false,
  })
  if (live !== mine) return

  mine.timer = $.clock.every(GITHUB_EVERY_MS, () => quietly(tick($, mine)))
  quietly(readHelper($, mine))
  quietly(countTokens($, mine))
  // Not awaited: the first GitHub answer takes a few seconds, and neither
  // the session's start nor the command should wait for it.
  quietly(refresh($, mine))
}

const switchOn = async ($: EngineInterface): Promise<void> => {
  // Switching on here takes the dashboard over: the list holds this session
  // alone, and the session that had it stops at its next tick.
  await $.store.set('active', [await $.session.id()])
  await start($)
}

const switchOff = async ($: EngineInterface): Promise<void> => {
  const id = await $.session.id()
  const active = await activeSessions($)
  // The id a /clear ended goes too: it would otherwise still hold the
  // dashboard that was just switched off.
  const ended = live.carry?.from
  await $.store.set(
    'active',
    active.filter(one => one !== id && one !== ended),
  )
  stop()
  $.ui.status(undefined)
}

// A tool call needs the plan to know the projects. It can arrive straight
// after a start or a reload, before the first refresh has read the plan, so
// the plan is read here rather than a valid project refused.
const planFor = async ($: EngineInterface, mine: Live): Promise<Plan | { error: string }> => {
  if (mine.plan !== null) return mine.plan

  const loaded = await loadPlan($)
  if ('error' in loaded) return { error: `The dashboard cannot use plan.json: ${loaded.error}.` }
  mine.plan ??= loaded

  return mine.plan
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: named($).name,
      description: 'Switch the project dashboard page on or off for this session',
      argumentHint: '[on|off|status|quiet|wake]',
    })
    if (await isActive($)) {
      if ((await homeFolder($)) === null) $.ui.status(NO_HOME_TEXT)
      else await start($, true)
    }

    return next(e)
  })

  // A /clear or a resume ends the session but not the process, and no
  // `session.start` follows. What is noted here lets the next tick hand the
  // dashboard to the new session id instead of stopping.
  on('session.end', async ($, e, next) => {
    const mine = live
    if (mine.isOn && (e.reason === 'clear' || e.reason === 'resume')) {
      // A second /clear before the first was taken up keeps the first id and
      // folder: that id is the one the store still names. One resume among
      // them makes the whole carry a resume, with its stricter folder check.
      const pending = mine.carry
      const root = pending === null ? await folderOf($) : pending.root
      if (live === mine) {
        mine.carry = {
          from: pending?.from ?? e.sessionId,
          root,
          reason: pending?.reason === 'resume' || e.reason === 'resume' ? 'resume' : 'clear',
        }
      }
    }

    return next(e)
  })

  // A turn of the main loop takes in every prompt the engine held for it,
  // so what was listed as waiting before it has arrived (see `hand.ts`).
  on('turn.start', async ($, e, next) => {
    const mine = live
    if (mine.isOn && e.agentId === undefined && mine.untold.length > 0) {
      const now = await $.clock.now().catch(() => null)
      if (now !== null && live === mine) {
        // One at a time, by key: each leaves the list, and whoever waited
        // for it hears that it is in.
        const stay = enteredBefore(mine.untold, now)
        for (const one of mine.untold.filter(other => !stay.includes(other))) {
          entered($, mine, one.key, false)
        }
      }
    }

    return next(e)
  })

  // The command hook is written once per name the mod can have. Like the
  // tool hooks below, it first checks that the call is for this copy and
  // passes it on if not.
  for (const modName of ['dashboard', 'dashboard-dev'] as const) {
    on('command.run', { command: modName }, async ($, e, next) => {
      const names = named($)
      if (e.command !== names.name) return next(e)

      const wanted = e.args.trim()
      if (wanted === 'off') {
        await switchOff($)

        return { text: OFF_TEXT }
      }
      if (wanted === 'status') {
        return {
          text:
            live.board === null
              ? NO_DATA_TEXT
              : `${statusText(live.board.rows)}\nWake-ups: ${live.isQuiet ? 'off (quiet)' : 'on'}`,
        }
      }
      if (wanted === 'quiet' || wanted === 'wake') {
        const mine = live
        if (!mine.isOn) return { text: OFF_TEXT }

        mine.isQuiet = wanted === 'quiet'
        await $.store.set('quiet', mine.isQuiet)

        return { text: mine.isQuiet ? QUIET_TEXT : WAKE_TEXT }
      }
      // Only the exact words switch it on: a typo in a repo session must not
      // start a helper there.
      if (wanted !== '' && wanted !== 'on') return { text: names.usage }
      if ((await homeFolder($)) === null) return { text: NO_HOME_TEXT }

      await switchOn($)

      return { text: `Dashboard is on for this session. Open ${names.url} in a browser.` }
    }).catch(($, e, next) => (next.called ? next(e) : { text: FAILED_COMMAND }))

  }

  // The tools are matched by pattern: a mod's own tool names are not in the
  // engine's list of known tools until the mod has registered them.
  {
    on('tool.call', { tool: /^mcp__dashboard(-dev)?__report$/ }, async ($, e, next) => {
      const names = named($)
      if (e.tool !== names.reportTool) return next(e)

      const mine = live
      if (!mine.isOn) return { deny: names.toolOff }

      const plan = await planFor($, mine)
      if ('error' in plan) return { deny: plan.error }

      // Everything that waits comes before the state is read, so two calls
      // at once cannot both start from the same state and lose one change.
      const now = await $.clock.now()
      const done = applyReport(
        e as ReportInput,
        {
          overrides: mine.overrides,
          notes: mine.notes,
          activity: mine.activity,
          ready: mine.ready,
          waits: mine.waits,
        },
        plan.projects.map(project => project.repo),
        now,
        shownPrs(mine),
      )
      if ('error' in done) return { deny: done.error }

      // A finished step also goes into the project's history file.
      const project = (e as ReportInput).project
      // "Ready to merge" is said only of a pull request whose four parts
      // hold and that waits for nothing: the user reads those words as "one
      // click and it is done". It is judged with the results and the wait
      // this very call brings, and nothing of the call is kept when the
      // words are refused.
      const words = (e as ReportInput).text
      if (typeof project === 'string' && typeof words === 'string' && saysReadyToMerge(words)) {
        const data = mine.repos[project]
        if (data?.error === true) {
          return {
            deny: `Nothing was recorded: GitHub did not answer for ${project} at the last read, so whether a pull request is ready to merge is not known. Report it again after a read that GitHub answers.`,
          }
        }
        const open = data ? openPrs(project, data, mine.merged) : []
        const isAnyReady = open.some(
          pr =>
            pr.mergeable !== false &&
            readyOf(
              pr,
              entryFor(done.held.ready, project, pr.number),
              entryFor(mine.changelogs, project, pr.number),
              mine.starts[prKey(project, pr.number)],
              (done.held.waits ?? mine.waits)[prKey(project, pr.number)],
            ).isReady,
        )
        if (!isAnyReady) {
          // A wait can be the one thing in the way; then the refusal says so,
          // or the four parts named here would all hold and explain nothing.
          const waits = done.held.waits ?? mine.waits
          const waiting = open.map(pr => waits[prKey(project, pr.number)]).find(wait => wait !== undefined)
          const alsoWaits =
            waiting === undefined
              ? ''
              : `, and #${waiting.pr} still waits for ${waiting.reason} (report waitOver once that is done)`

          return {
            deny: `Nothing was recorded: no open pull request of ${project} is ready to merge on the dashboard. Its checks, review, changelog and privacy must all hold, without conflicts${alsoWaits}. Say what is done and what is missing instead.`,
          }
        }
      }
      const step =
        typeof project === 'string' && done.held.activity !== mine.activity
          ? done.held.activity[project]?.at(-1)
          : undefined
      // A card that turns to "your turn", or says something new there, is
      // news for the user. The same line reported again, to keep the card
      // fresh, is not.
      const before = typeof project === 'string' ? mine.overrides[project] : undefined
      const after = typeof project === 'string' ? done.held.overrides[project] : undefined
      const turnedToUser =
        typeof project === 'string' &&
        after !== undefined &&
        after !== before &&
        after.state === 'you' &&
        (before?.state !== 'you' || before.text !== after.text)
          ? { project, text: after.text }
          : null
      mine.overrides = done.held.overrides
      mine.notes = done.held.notes
      mine.activity = done.held.activity
      mine.ready = done.held.ready ?? mine.ready
      const waitsChanged = done.held.waits !== undefined && done.held.waits !== mine.waits
      mine.waits = done.held.waits ?? mine.waits
      // A reported review of a pull request is one round of its step, once
      // per commit: the same result handed in again counts nothing.
      const reviewed = e as { pr?: unknown; review?: unknown; commit?: unknown }
      if (
        typeof project === 'string' &&
        typeof reviewed.pr === 'number' &&
        typeof reviewed.commit === 'string' &&
        reviewed.review !== undefined
      ) {
        const counted = noteRound(mine.prFacts, prKey(project, reviewed.pr), reviewed.commit)
        if (counted !== mine.prFacts) {
          mine.prFacts = counted
          await $.store.set('prFacts', counted).catch(() => {})
        }
      }
      await $.store.set('overrides', mine.overrides)
      await $.store.set('notes', mine.notes)
      await $.store.set('activity', mine.activity)
      await $.store.set('ready', mine.ready)
      if (waitsChanged) await $.store.set('waits', mine.waits)
      // After the store, so a slow disk cannot leave the report unsaved.
      if (typeof project === 'string' && step !== undefined) {
        await remember($, mine, project, 'step', step.text, step.at, done.detail)
      }
      // A reported result can make a pull request ready, which alerts.
      await publish($, mine, true)
      // Not when a question, hand work or a ready pull request of the same
      // project raised an alert a moment ago: the card then only says what
      // that alert said already.
      const lastFor = turnedToUser === null ? undefined : mine.alertedFor[turnedToUser.project]
      const isSaidAlready = lastFor !== undefined && now - lastFor < QUIET_AFTER_ALERT_MS
      if (turnedToUser !== null && !isSaidAlready) {
        await alert($, mine, `${turnedToUser.project}: ${turnedToUser.text}`, 'Your turn')
      }

      return { result: done.answer }
    }).catch(($, e, next) => (next.called ? next(e) : { deny: FAILED_CALL }))

    on('tool.call', { tool: /^mcp__dashboard(-dev)?__queue$/ }, async ($, e, next) => {
      const names = named($)
      if (e.tool !== names.queueTool) return next(e)

      const mine = live
      if (!mine.isOn) return { deny: names.toolOff }
      if (mine.board === null) return { deny: NO_DATA_TEXT }

      // Built fresh, so a report made a moment ago is in it.
      await publish($, mine)
      if (mine.board === null) return { deny: NO_DATA_TEXT }

      return { result: queueText(mine.board, await $.clock.now(), mine.isQuiet, mine.alertState) }
    }).catch(($, e, next) => (next.called ? next(e) : { deny: FAILED_CALL }))

    on('tool.call', { tool: /^mcp__dashboard(-dev)?__steps$/ }, async ($, e, next) => {
      const names = named($)
      if (e.tool !== names.stepsTool) return next(e)

      const mine = live
      if (!mine.isOn) return { deny: names.toolOff }

      const input = e as Record<string, unknown>
      const now = await $.clock.now()
      const afterChange = async (): Promise<ReturnType<typeof advance>> => {
        const moved = await settleLists($, mine, now)
        await rememberOpened($, mine, moved.opened, now)
        await publish($, mine)
        await alertOpened($, mine, moved.opened, now)

        return moved
      }

      if (input.read !== undefined) {
        const others = Object.keys(STEPS_SCHEMA.properties).filter(
          key => !['id', 'step', 'read'].includes(key) && input[key] !== undefined,
        )
        if (input.read !== true || others.length > 0) {
          return { deny: 'read goes with id, and step to read one step; it changes nothing, so it takes nothing else.' }
        }
        const read = readBack(input, mine.checklists, mine.listEnds, now)

        return 'error' in read ? { deny: read.error } : { result: read.text }
      }

      if (input.close === true) {
        const gone = closeChecklist(input.id, mine.checklists)
        if ('error' in gone) return { deny: gone.error }

        const closing = mine.checklists.find(one => one.id === input.id)
        if (closing !== undefined) mine.listEnds = endList(mine.listEnds, closing, 'closed', now)
        mine.checklists = gone.held
        mine.running = Object.fromEntries(
          Object.entries(mine.running).filter(([key]) => !key.startsWith(`${String(input.id)}:`)),
        )
        mine.lateRuns = Object.fromEntries(
          Object.entries(mine.lateRuns).filter(([key]) => !key.startsWith(`${String(input.id)}:`)),
        )
        await afterChange()
        const behind = nextWords(String(input.id), mine.checklists, mine.listEnds, [])

        return { result: `Checklist ${String(input.id)} was closed.${behind === '' ? '' : ` ${behind}`}` }
      }

      if (input.go === true) {
        const opened = goList(input.id, mine.checklists, mine.listEnds, now)
        if ('error' in opened) return { deny: opened.error }

        const list = opened.checklist
        mine.checklists = opened.held
        await remember($, mine, list.project, 'note', `Steps for you: "${list.title}" (${stepCount(list)})`, now)
        await afterChange()
        await alertOpened($, mine, [{ list }], now)

        return { result: `Checklist ${list.id} is open now: "${list.title}".` }
      }

      const isRunReport = input.starting === true || input.ran !== undefined || input.notRun !== undefined
      if (isRunReport && (input.fixing !== undefined || input.fixed !== undefined)) {
        return { deny: 'fixing and fixed go in a call of their own, not with starting, ran or notRun. Nothing was recorded.' }
      }
      if (isRunReport) {
        // Only a run the user asked for with a click, and that is still
        // wanted, can be started or reported on.
        const key = `${String(input.id)}:${String(input.step)}`
        const list = mine.checklists.find(one => one.id === input.id)
        const step = input.step
        const run = mine.running[key]
        // A started run the page has given up on can still report. It can
        // never be started again.
        const lateAt = input.starting === true ? undefined : mine.lateRuns[key]
        const notAsked = {
          deny:
            input.starting === true
              ? `Do not type it: no run is asked for on step ${String(input.step)} of checklist ${String(input.id)} any more.`
              : `No run was asked for on step ${String(input.step)} of checklist ${String(input.id)}.`,
        }
        if ((run === undefined && lateAt === undefined) || list === undefined || typeof step !== 'number') {
          return notAsked
        }
        if (input.starting === true) {
          if (run === undefined) return notAsked
          // The one moment a run may begin: asked for, not begun before, and
          // its step still the one in front of the user.
          if (run.startedAt !== null) {
            return { deny: `Do not type it: this run of step ${step} was already started.` }
          }
          if (activeIndex(list) + 1 !== step) {
            mine.running = without(mine.running, key)

            return { deny: `Do not type it: step ${step} is no longer the current step.` }
          }
          mine.running = { ...mine.running, [key]: { ...run, startedAt: now } }
          await publish($, mine)

          return {
            result: `Go: type the line of step ${step} now, then report with ran or notRun.`,
          }
        }
        // From here on it is a report. It counts for a run the session
        // started: the one the page waits for, or one it gave up on since.
        // A second Run click that has not started yet does not stand in the
        // way: the report answers what that click was made for.
        const hasStarted = run !== undefined && run.startedAt !== null
        const isLate = !hasStarted && lateAt !== undefined
        if (isLate && (now - lateAt >= RUN_LATE_MS || activeIndex(list) + 1 !== step)) {
          mine.lateRuns = without(mine.lateRuns, key)

          return {
            deny: `Nothing was recorded: step ${step} of checklist ${list.id} is no longer waiting for this run.`,
          }
        }
        if (input.ran !== undefined && !hasStarted && !isLate) {
          return {
            deny: 'Call the steps tool with starting true before you type a line. Nothing was recorded.',
          }
        }
        // A late run is used up only by a report that is taken: one that is
        // refused for its shape can be sent again.
        const takeLate = (): void => {
          mine.lateRuns = without(mine.lateRuns, key)
          if (isLate) dropProblems(mine, noReportText(list.title, step))
        }
        if (input.notRun !== undefined) {
          const noted = updateStep(
            { id: list.id, step, note: `Not run: ${String(input.notRun)}` },
            mine.checklists,
            now,
          )
          if ('error' in noted) return { deny: noted.error }

          mine.checklists = noted.held
          takeLate()
          // A late "not typed" says nothing about a Run click the user made
          // since: that one is still wanted.
          if (!isLate) mine.running = without(mine.running, key)
          await afterChange()

          return { result: `Recorded: step ${step} of "${list.title}" was not run.` }
        }
        const tail =
          typeof input.ran === 'string'
            ? input.ran.split(/\r?\n/)
            : Array.isArray(input.ran)
              ? input.ran.filter((line): line is string => typeof line === 'string')
              : null
        if (tail === null) {
          return { deny: 'ran is the last lines the command printed: a list of lines, or one text.' }
        }
        if (input.worked !== undefined && typeof input.worked !== 'boolean') {
          return { deny: 'worked is true or false. Nothing was recorded.' }
        }
        const keepAsks = input.keepAsks === true
        if (input.worked === true && keepAsks) {
          return {
            deny: 'worked does not go with keepAsks: with keepAsks you could not read the result, so you cannot say it worked. Nothing was recorded.',
          }
        }
        mine.checklists = runResult(
          mine.checklists,
          list.id,
          step,
          { exitCode: null, tail, keepAsks, worked: input.worked === true },
          now,
        )
        takeLate()
        mine.running = without(mine.running, key)
        const isClosed = mine.checklists.find(one => one.id === list.id)?.steps[step - 1]?.state === 'done'
        await remember($, mine, list.project, 'note', `Ran for you: step ${step} of "${list.title}"${isClosed ? ', and it worked' : ''}`, now)
        const settled = await afterChange()
        if (isClosed) {
          const isFinished = settled.finished.some(one => one.id === list.id)

          return {
            result: `Recorded: the output is on step ${step} of "${list.title}". The run did what the step says, so the step is done.${isFinished ? ' The checklist is finished.' : ''}`,
          }
        }

        return {
          result: `Recorded: the output is on step ${step} of "${list.title}". The user ${keepAsks ? 'types the answer and marks' : 'marks'} it done.`,
        }
      }

      if (input.fixing !== undefined || input.fixed !== undefined) {
        const marked = markFixing(input, mine.checklists, now)
        if ('error' in marked) return { deny: marked.error }

        mine.checklists = marked.held
        const list = marked.list
        const fix = marked.list.steps[Number(input.step) - 1]
        const said = marked.isFixed ? String(fix?.note ?? '').replace(/^Fixed: /, '') : (fix?.fixing?.text ?? '')
        await remember(
          $,
          mine,
          list.project,
          'note',
          `${marked.isFixed ? 'Fixed' : 'Being fixed'}: step ${String(input.step)} of "${list.title}": ${said}`,
          now,
        )
        await afterChange()
        // The list waits for the user again: they are told, as when it opened.
        if (marked.isFixed) await alert($, mine, `${list.project}: ${list.title} is fixed: ${said}`, 'Your steps', list.project)

        return { result: marked.answer }
      }

      if (input.id !== undefined) {
        const changed = updateStep(input, mine.checklists, now)
        if ('error' in changed) return { deny: changed.error }

        mine.checklists = changed.held
        // A step that is no longer in front of the user has no run to wait for.
        const moved = mine.checklists.find(one => one.id === input.id)
        if (moved === undefined || activeIndex(moved) + 1 !== input.step) {
          mine.running = without(mine.running, `${String(input.id)}:${String(input.step)}`)
          mine.lateRuns = without(mine.lateRuns, `${String(input.id)}:${String(input.step)}`)
        }
        const settled = await afterChange()
        if (!settled.finished.some(one => one.id === input.id)) return { result: changed.answer }

        const behind = nextWords(String(input.id), mine.checklists, mine.listEnds, settled.opened)

        return { result: `${changed.answer} The checklist is finished.${behind === '' ? '' : ` ${behind}`}` }
      }

      const plan = await planFor($, mine)
      if ('error' in plan) return { deny: plan.error }
      const repos = plan.projects.map(project => project.repo)
      if (input.chain !== undefined || input.lists !== undefined) {
        return postChainCall($, mine, plan, input, repos, now, afterChange)
      }
      if (input.saveAs !== undefined && (typeof input.saveAs !== 'string' || !SAVED_NAME.test(input.saveAs))) {
        return { deny: SAVED_NAME_TEXT }
      }
      let source = input
      if (input.fromSaved !== undefined) {
        const loaded = await loadChecklist($, mine, plan, input.project, input.fromSaved)
        if ('error' in loaded) return { deny: loaded.error }

        source = { ...loaded.value, ...orderOf(input), project: input.project }
      }
      const id = `c${mine.checklistCounter + 1}`
      const chainId = `q${mine.chainCounter + 1}`
      const opened =
        input.after === undefined
          ? openChecklist(source, mine.checklists, repos, now, id)
          : postAfter(source, mine.checklists, repos, now, id, chainId, mine.listEnds)
      if ('error' in opened) return { deny: opened.error }

      const list = opened.checklist
      const count = stepCount(list)
      mine.checklists = opened.held
      mine.checklistCounter += 1
      await $.store.set('checklistCounter', mine.checklistCounter)
      if ('isNewChain' in opened && opened.isNewChain) {
        mine.chainCounter += 1
        await $.store.set('chainCounter', mine.chainCounter)
      }
      if (typeof input.saveAs === 'string') await saveChecklist($, mine, plan, list, input.saveAs)
      if (list.after !== undefined) {
        await remember($, mine, list.project, 'note', `Steps for later: "${list.title}" (${count}), after ${list.after}`, now)
        await afterChange()

        return {
          result: `Checklist ${list.id} is on the dashboard: "${list.title}", ${count}. It waits for ${list.after} (chain ${list.chain?.id ?? ''}) and opens when ${list.after} is finished.`,
        }
      }
      await remember($, mine, list.project, 'note', `Steps for you: "${list.title}" (${count})`, now)
      await afterChange()
      await alert($, mine, `${list.project}: ${list.title}`, 'Your steps', list.project)

      return { result: `Checklist ${list.id} is on the dashboard: "${list.title}", ${count}.` }
    }).catch(($, e, next) => (next.called ? next(e) : { deny: FAILED_CALL }))

    on('tool.call', { tool: /^mcp__dashboard(-dev)?__restart$/ }, async ($, e, next) => {
      const names = named($)
      if (e.tool !== names.restartTool) return next(e)

      const mine = live
      if (!mine.isOn) return { deny: names.toolOff }

      const input = e as Record<string, unknown>
      if (input.done === true) {
        if (mine.restart === null) return { deny: 'No restart was asked for on the dashboard.' }

        mine.restart = null
        restartAskedHere = null
        await $.store.set('restart', null)
        await publish($, mine)

        return { result: 'The restart request is closed.' }
      }

      const plan = await planFor($, mine)
      if ('error' in plan) return { deny: plan.error }

      const now = await $.clock.now()
      const marked = markRestart(
        input,
        mine.restart,
        plan.projects.map(project => project.repo),
        now,
      )
      if ('error' in marked) return { deny: marked.error }

      const wasSafe = isRestartSafe(mine, now)
      mine.restart = marked.held
      await $.store.set('restart', mine.restart)
      await publish($, mine)
      await alertIfSafe($, mine, wasSafe)

      return { result: marked.answer }
    }).catch(($, e, next) => (next.called ? next(e) : { deny: FAILED_CALL }))

    on('tool.call', { tool: /^mcp__dashboard(-dev)?__sessions$/ }, async ($, e, next) => {
      const names = named($)
      if (e.tool !== names.sessionsTool) return next(e)

      const mine = live
      if (!mine.isOn) return { deny: names.toolOff }

      const plan = await planFor($, mine)
      if ('error' in plan) return { deny: plan.error }

      const now = await $.clock.now()
      const taken = takeSessions(
        e as Record<string, unknown>,
        plan.projects.map(project => project.repo),
        now,
      )
      if ('error' in taken) return { deny: taken.error }

      const wasSafe = isRestartSafe(mine, now)
      mine.sessions = taken.held
      // The page shows the list whether or not it could be stored. Unstored,
      // a restart brings back the list stored before it, and the answer
      // says so.
      const isStored = await $.store.set('sessions', mine.sessions).then(
        () => true,
        () => false,
      )
      await publish($, mine).catch(() => {})
      await alertIfSafe($, mine, wasSafe)

      return {
        result: isStored
          ? taken.answer
          : `${taken.answer} It could not be stored: after a restart the page shows the list stored before this one, or none. Hand it in again then.`,
      }
    }).catch(($, e, next) => (next.called ? next(e) : { deny: FAILED_CALL }))

    on('tool.call', { tool: /^mcp__dashboard(-dev)?__requests$/ }, async ($, e, next) => {
      const names = named($)
      if (e.tool !== names.requestsTool) return next(e)

      const mine = live
      if (!mine.isOn) return { deny: names.toolOff }

      const input = e as Record<string, unknown>
      if (input.proposal !== undefined) {
        if (input.close !== true) return { deny: 'To close a proposal give its id and close true.' }

        const gone = closeProposal(mine.proposals, input.proposal)
        if ('error' in gone) return { deny: gone.error }

        mine.proposals = gone.held
        await $.store.set('proposals', mine.proposals)
        await publish($, mine)

        return { result: `Proposal ${String(input.proposal)} was closed.` }
      }
      if (input.id === undefined) {
        return { result: openText(mine.requests, mine.proposals, mine.outbox) }
      }

      const now = await $.clock.now()
      const before = mine.requests.find(one => one.id === input.id)
      const changed = setRequest(mine.requests, input, now)
      if ('error' in changed) return { deny: changed.error }

      mine.requests = trimRequests(changed.held)
      await $.store.set('requests', mine.requests)
      const after = changed.held.find(one => one.id === input.id)
      if (after !== undefined) {
        await copyRequests($, mine, after.project)
        // A new state is part of what happened in the project; a note alone
        // only changes the line beside the request.
        if (before?.state !== after.state) {
          await remember(
            $,
            mine,
            after.project,
            'request',
            `${after.id} is now "${requestWords[after.state]}"${after.note === null ? '' : `: ${after.note}`}`,
            now,
          )
        }
      }
      await publish($, mine)

      return { result: changed.answer }
    }).catch(($, e, next) => (next.called ? next(e) : { deny: FAILED_CALL }))

    on('tool.call', { tool: /^mcp__dashboard(-dev)?__ideas$/ }, async ($, e, next) => {
      const names = named($)
      if (e.tool !== names.ideasTool) return next(e)

      const mine = live
      if (!mine.isOn) return { deny: names.toolOff }

      const input = e as { project?: unknown; ideas?: unknown; id?: unknown; close?: unknown }
      const now = await $.clock.now()
      if (input.id !== undefined) {
        if (input.close !== true) return { deny: 'To take an idea back give its id and close true.' }

        const closed = closeIdea(mine.ideas, input.id, now)
        if ('error' in closed) return { deny: closed.error }

        mine.ideas = trimIdeas(closed.held)
        const isKept = await isStored($, 'ideas', mine.ideas)
        await publish($, mine)

        return { result: isKept ? closed.answer : `${closed.answer} It ${NOT_STORED}` }
      }
      if (input.ideas === undefined && input.project === undefined) return { result: ideasText(mine.ideas) }

      const plan = await planFor($, mine)
      if ('error' in plan) return { deny: plan.error }

      const added = addIdeas(
        mine.ideas,
        input,
        plan.projects.map(project => project.repo),
        now,
        mine.ideaCounter,
      )
      if ('error' in added) return { deny: added.error }

      mine.ideas = trimIdeas(added.held)
      mine.ideaCounter = added.counter
      // The counter first: an id that was shown is never given out again.
      const isCounted = await isStored($, 'ideaCounter', mine.ideaCounter)
      const isKept = await isStored($, 'ideas', mine.ideas)
      await publish($, mine)

      return { result: isCounted && isKept ? added.answer : `${added.answer} It ${NOT_STORED}` }
    }).catch(($, e, next) => (next.called ? next(e) : { deny: FAILED_CALL }))

    on('tool.call', { tool: /^mcp__dashboard(-dev)?__decide$/ }, async ($, e, next) => {
      const names = named($)
      if (e.tool !== names.decideTool) return next(e)

      const mine = live
      if (!mine.isOn) return { deny: names.toolOff }

      const input = e as DecideInput & { id?: unknown; withdraw?: unknown }

      if (input.withdraw === true) {
        const gone = withdrawDecision(String(input.id), {
          decisions: mine.decisions,
          counter: mine.decisionCounter,
        })
        if ('error' in gone) return { deny: gone.error }

        mine.decisions = gone.held.decisions
        await $.store.set('decisions', mine.decisions)
        await publish($, mine)

        return { result: `Decision ${String(input.id)} was withdrawn.` }
      }

      const plan = await planFor($, mine)
      if ('error' in plan) return { deny: plan.error }

      // As in the report tool: wait first, then read the state and change it.
      const now = await $.clock.now()
      // Besides the plan's projects, a question may be about a project the
      // user asked for, or (with no project given) about none at all.
      const known = [
        ...plan.projects.map(project => project.repo),
        ...mine.proposals.map(one => one.name),
      ]
      const opened =
        input.project === undefined
          ? openDecision(
              { ...input, project: NO_PROJECT },
              { decisions: mine.decisions, counter: mine.decisionCounter },
              [NO_PROJECT],
              now,
            )
          : openDecision(
              input,
              { decisions: mine.decisions, counter: mine.decisionCounter },
              known,
              now,
            )
      if ('error' in opened) return { deny: opened.error }

      mine.decisions = opened.held.decisions
      mine.decisionCounter = opened.held.counter
      await $.store.set('decisions', mine.decisions)
      await $.store.set('decisionCounter', mine.decisionCounter)
      await publish($, mine)
      await alert(
        $,
        mine,
        `${opened.decision.project === NO_PROJECT ? 'Dashboard' : opened.decision.project}: ${opened.decision.question}`,
        'Decision needed',
        opened.decision.project === NO_PROJECT ? undefined : opened.decision.project,
      )

      return {
        result: `Decision ${opened.decision.id} is on the dashboard, waiting for the user.`,
      }
    }).catch(($, e, next) => (next.called ? next(e) : { deny: FAILED_CALL }))
  }
}
