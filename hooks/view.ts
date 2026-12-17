// Turns a board into what the page shows: tiles, one card per project and a
// few lists. Only words and tones here, so every label and number on screen
// can be tested without drawing anything. The page (server/page.html) draws
// this as it is and decides nothing itself.

import type {
  AlertState,
  AppSession,
  BadgeKind,
  Checklist,
  Dashboard,
  DecisionKind,
  Draft,
  FeatureRequest,
  HandStep,
  HandStepState,
  HistoryKind,
  ListEnd,
  MergeMethod,
  OpenPr,
  PartState,
  PrLook,
  Priority,
  Ready,
  RequestState,
  Row,
  SessionsReport,
  Slots,
  StatusKind,
  StepState,
} from '../types'
import { testAlertWait } from './actions'
import { isNews } from './files'
import { MISSES_SAID } from './plan'
import { isOnlyUnchecked, saysReadyToMerge, WAITS_FOR } from './ready'
import { requestWords } from './requests'
import { restartBand, restartFactsOf } from './restart'
import type { RestartBand } from './restart'
import { SESSIONS_STALE_MS, sessionsOf, straySessions } from './sessions'
import { activeIndex, fingerprintOf, guessAnswerLines, isUsersTurn, waitOf, waitWords } from './steps'

export type Tone = 'plain' | 'dim' | 'accent' | 'good' | 'warn' | 'bad'
export type Tile = { label: string; value: string; sub: string; tone: Tone }
export type Card = {
  repo: string
  meta: string
  badge: { label: string; tone: Tone }
  // The plan is complete (or verified) and nothing else is to be done: the
  // page shows the card apart, at the end. Only such a card has the field.
  isFinished?: true
  segments: { state: StepState; title: string }[]
  progress: string
  status: string
  statusAge: string | null
  note: string | null
  activity: string[]
  moreActivity: string[]
  // `headOid` is the commit this card describes. The page sends it back with
  // the click, and the merge is refused if the pull request has moved on.
  merge: {
    repo: string
    pr: number
    headOid: string
    label: 'Merge' | 'Merge anyway' | 'Merge without checks'
    // Whether the button is the filled one: the merge is the user's to do
    // now. "Merge anyway" asks the user to overrule a part, so it does not.
    leads: boolean
    confirm: string
  } | null
  mergeNote: string | null
  // The project's drafted release; absent without one. The page shows the
  // button only when `canPublish` holds, and the note otherwise. The tag goes
  // back with the click, and the release is published only if it is still
  // that draft.
  draft?: {
    repo: string
    tag: string
    label: string
    canPublish: boolean
    note: string | null
    confirm: string
  }
  // Why the last Publish click did nothing; absent when there is nothing to
  // say. It can stand without a draft: the draft may be what went missing.
  publishNote?: string
  // What the project's session is doing as the app showed it, with the age
  // of that reading; absent until the orchestrator has handed a list in.
  session?: string
  // One line on the open pull requests behind the first one; null without any.
  otherPulls: string | null
  // How many ideas the project's session offers, in words; null without any.
  ideas: string | null
  // Its place in the order of work, and what is left of its plan.
  rank: string
  // Null while nothing of the project was read, unless it is on hold.
  left: string | null
  waits: string | null
  // The user's setting, with the three choices the card offers.
  priority: { value: Priority; options: { value: Priority; label: string }[] }
  // The parts of the ready check (four, or five while it waits for
  // something); empty without a pull request.
  ready: { state: PartState; text: string }[]
  // What the shown pull request still lacks, for the row: what it waits
  // for ("waits for the stick check"), then the parts that failed and those
  // that are missing, by name. null when nothing lacks or there is none.
  lacks: { waits: string | null; failed: string[]; missing: string[] } | null
  // How many things happened in this project since the user last opened it.
  unread: number
  // What the project's window shows.
  detail: {
    summary: string | null
    // `detail` is what the project's plan text says about the step.
    // `stats` are short phrases on what the step took; empty without any.
    track: { state: StepState | 'waiting'; name: string; note: string; detail: string | null; stats: string[] }[]
    // The plan text's opening lines, and its sections that match no step.
    planIntro: string | null
    planExtras: { name: string; text: string }[]
    // `detail` is the session's own account of a step, opened with a click.
    // `stats`: the time since the step before, and the tokens in between.
    // `at` is the line's own time, which tells two entries with the same
    // words apart.
    history: {
      at: number
      kind: string
      text: string
      age: string
      isNew: boolean
      detail: string | null
      stats: string[]
    }[]
    // All the project's tokens and for how long they are counted; null
    // until they were counted once.
    totals: { tokens: string; since: string } | null
    // Its tokens since Monday and in the week before; null without any.
    week: string | null
    hasOlder: boolean
    // The look into the shown pull request; null without one. Everything
    // but the title is empty until GitHub was asked about this commit.
    pull: {
      title: string
      summary: string | null
      total: string | null
      files: { path: string; change: string }[]
      more: string | null
      findings: string[]
    } | null
    // What the project's session offers to improve, oldest first.
    ideas: IdeaCard[]
    // The open pull requests behind the first one, each with the same look
    // and with its own ready lines and merge button.
    morePulls: {
      title: string
      summary: string | null
      total: string | null
      files: { path: string; change: string }[]
      more: string | null
      findings: string[]
      ready: { state: PartState; text: string }[]
      merge: Card['merge']
      mergeNote: string | null
    }[]
    // The user's feature requests for this project, newest first, each with
    // where it stands in words.
    requests: RequestLine[]
    // The window's head and its four views, shaped for them. The fields
    // above stay for a page from before the views.
    views: WindowViews
  }
}
export type RequestLine = {
  id: string
  text: string
  state: string
  tone: Tone
  age: string
  note: string | null
}
// One thing in "Now" that waits for the user: a question, or a list of hand
// work, named by its title and the number of its current step.
// A list that waits for another one is a `queued` row: greyed, without a
// button. Both kinds carry the chain they belong to, in order.
export type WaitRow =
  | { key: string; kind: 'question'; label: string; text: string; age: string; decision: string }
  | {
      key: string
      kind: 'steps'
      label: string
      text: string
      age: string
      checklist: string
      chainTitle: string | null
      chain: ChainLine[] | null
    }
  | {
      key: string
      kind: 'queued'
      label: string
      text: string
      age: string
      chainTitle: string | null
      chain: ChainLine[]
    }
// One list of a chain, as its line in the window: done or closed (gone from
// the board), the one in front ("now"), or one that waits. `checklist` is set
// for a list still open, so a waiting one can show its steps from `queued`.
export type ChainLine = {
  place: number
  title: string
  project: string
  state: 'done' | 'closed' | 'now' | 'waits'
  words: string
  checklist: string | null
}
export type PullBlock = {
  key: string
  // Where its title, button, findings, text and files are: 0 is
  // `detail.pull` with the card's merge button, n is `detail.morePulls[n - 1]`.
  source: number
  // What it waits for first, then the four parts; each with a mark, so the
  // colour is never the only sign.
  ready: { state: PartState; mark: string; text: string }[]
  isReady: boolean
  // As `merge.leads` of a card: its Merge button is the filled one.
  leads: boolean
  // How many of its findings show before "All N findings".
  findingsShown: number
  allFindings: string | null
}
// `took` and `rounds` stand on the line; the other phrases and the tokens
// only in the opened step.
export type PlanLine = {
  key: string
  state: StepState | 'waiting'
  name: string
  words: string
  took: string | null
  rounds: string | null
  more: string[]
  tokens: string | null
  hasText: boolean
}
// What a history entry took, apart from its words.
export type HistoryViewLine = { took: string | null; tokens: string | null; hasAccount: boolean }
// The views carry what the window needs shaped, and no long text twice: the
// head's name, visibility and status are the card's; the summary, the plan's
// and the steps' texts, the entries of the history, the pull requests and
// their findings, the requests and the ideas stay in `detail`. Plan and
// history lines are in the order of `detail.track` and `detail.history`;
// pull request blocks, requests and ideas point into `detail` by `source`
// or id.
export type WindowViews = {
  head: { caption: string }
  now: {
    count: number
    waits: WaitRow[]
    // The one row that is open when the window opens; null with several.
    openFirst: string | null
    pulls: PullBlock[]
    release: { title: string; canPublish: boolean; note: string | null; publishNote: string | null } | null
    // A failed merge or publish that has no block to stand in.
    problems: string[]
    session: string | null
    empty: { text: string; last: { kind: string; text: string; age: string } | null } | null
  }
  plan: {
    note: string | null
    // What the row's head said before the window had views: merged, left, and what a step waits for.
    facts: string
    lines: PlanLine[]
    openFirst: string | null
    extras: string | null
    empty: string | null
  }
  history: { week: string; allTime: string[]; lines: HistoryViewLine[]; hasOlder: boolean; empty: string | null }
  requests: {
    count: number
    // Ids into `detail.requests` and `detail.ideas`.
    open: string[]
    closed: string[]
    closedWords: string | null
    ideas: string[]
    ideasWords: string | null
    empty: string | null
  }
}
export type DecisionCard = {
  id: string
  project: string
  kind: string
  question: string
  detail: string | null
  // The first one is the recommended answer.
  options: { label: string; hint: string | null }[]
  age: string
}
export type Section = { title: string; items: string[]; tone: Tone }
// One thing that waits for the user, wherever it lives: the next step of
// hand work, a question, a pull request that can be merged, a release that
// can be published, or a turn the orchestrator reported in its own words.
// The page lists them in the order given and opens the project's window on a
// click, at the question when the row is one.
export type NeedRow = {
  kind: 'steps' | 'question' | 'merge' | 'publish' | 'turn'
  // The pill beside it: "Your steps", the kind of question, "Merge", ...
  label: string
  project: string
  text: string
  // Since when it waits, in words; null where no time is known.
  age: string | null
  // How many other projects wait behind this one, in words; null for none.
  holds: string | null
  open: { project: string; decision?: string }
}
// A chain that waits for the orchestrator, shown under "Needs you" so it
// does not seem to have vanished. `open.at` is the key of its row in the
// project's window.
export type HeldLine = {
  key: string
  label: string
  project: string
  text: string
  // Since when it stands, in words; null when the list before is not known.
  age: string | null
  open: { project: string; at: string }
}
export type View = {
  isLoading: boolean
  error: string | null
  // Everything that waits for the user, what unblocks the most first.
  needs: NeedRow[]
  // Chains held for the orchestrator: shown, never counted.
  held: HeldLine[]
  decisions: DecisionCard[]
  tiles: Tile[]
  footer: { text: string; tone: Tone }
  // How the last alert went, for the foot of the page. `testWaitMs` is set
  // while the dashboard takes no test alert click: how long that lasts from
  // the moment this board was built.
  alerts: { text: string; tone: Tone; testWaitMs?: number }
  cards: Card[]
  sections: Section[]
  // Hand work for the user: one entry per list that can be worked now.
  steps: StepsCard[]
  // Lists that wait for another one, read-only, oldest first.
  queued: QueuedCard[]
  // The band of an open restart request; null without one.
  restart: (RestartBand & { isOver: boolean }) | null
  // Projects the user asked for that do not exist yet, oldest first.
  proposals: { id: string; name: string; text: string; age: string }[]
  // Proposals for the setup itself (a skill, a hook) that are still open,
  // oldest first. A project's own ideas are on its card.
  ideas: IdeaCard[]
  // The user's "Hold all" switch. While it is on: the line the page shows,
  // and beside it since when. They are apart so that the page can announce
  // the line once and let the age tick on quietly.
  holdAll: { isOn: boolean; text: string | null; age: string | null }
}
// An idea the user can take or put off. An offer, never a question.
export type IdeaCard = { id: string; title: string; text: string; age: string }
export type QueuedCard = {
  id: string
  project: string
  title: string
  // What it waits for, and its place in its chain; null without a chain.
  waits: string
  chain: string | null
  // "list 3 of 4" for the card's list line; null without a chain.
  place: string | null
  // The list that waits behind this one, so the card can read on into it.
  nextList: string | null
  steps: {
    number: number
    text: string
    command: string | null
    where: string | null
    asks: string | null
    cannotUndo: boolean
    warn: string | null
    expect: string | null
    takes: string | null
  }[]
}
export type StepsCard = {
  id: string
  project: string
  title: string
  // Its place in its chain, such as "Setup, list 2 of 3", and the same
  // without the chain's title for the card's list line; null without one.
  chain: string | null
  place: string | null
  // The list that waits behind this one (in `queued`), which the card's
  // Next reads into at the last step; null when none waits.
  nextList: string | null
  // The list before this one in its chain, kept when it ended, which the
  // card's Previous reads back into from the first step. Read-only: nothing
  // on it can be marked or run. Null without a chain, when nothing was
  // kept, and when the board is too large for the page.
  before: {
    id: string
    title: string
    place: string | null
    // How it ended, such as "Finished 5 min ago".
    ended: string
    steps: {
      number: number
      state: HandStepState
      text: string
      warn: string | null
      expect: string | null
      takes: string | null
      note: string | null
      userNote: string | null
      asks: string | null
      answer: string | null
      command: string | null
      where: string | null
      cannotUndo: boolean
    }[]
  } | null
  canFail: true
  progress: string
  steps: {
    number: number
    state: HandStepState
    // Where a command runs, in a few words; null for this PC.
    where: string | null
    // Light Markdown, with its line breaks.
    text: string
    // The card's fixed places; null when the step has none.
    warn: string | null
    expect: string | null
    takes: string | null
    note: string | null
    // What the user wrote when they said the step did not work.
    userNote: string | null
    // What the user is to type before Done, in a few words, and once the
    // step is done what they typed. Both null on a step that asks nothing.
    asks: string | null
    answer: string | null
    // How many lines the answer box starts with: as the step says, or
    // guessed from `asks`. Null on a step that asks nothing.
    asksLines: number | null
    // True when the orchestrator could not read its run's result: the box
    // for the answer stays although a result is shown.
    keepAsks: boolean
    // Shown exactly as it will be typed. The fingerprint goes back with a
    // Run click, so a card that changed since it was drawn is refused.
    command: string | null
    fingerprint: string | null
    cannotUndo: boolean
    isActive: boolean
    isRunning: boolean
    // Why a session fixes this step, while it does; Run is off then.
    fixing: string | null
    result: { title: string; tail: string[]; age: string } | null
  }[]
}

const PC_EVERY_MS = 15_000
const GITHUB_EVERY_MS = 60_000
// From these values on, a tile is flagged: the PC is close to its limit, or
// most of a plan window is used up.
const CPU_BUSY_PERCENT = 85
const MEMORY_LOW_GB = 1.5
const USAGE_HIGH_PERCENT = 80
// How many finished steps a card shows before the rest go behind a click.
const STEPS_SHOWN = 3
// How many history entries of a project carry the session's own account.
const DETAILS_SHOWN = 20
// The helper takes a board of up to 1,000,000 bytes; this leaves room.
const BOARD_MAX_BYTES = 900_000
// How much a board leaves out to fit the page: 0 nothing, 1 the pull
// requests' own texts and the finished lists kept to read back, 2 also the
// plan texts and the steps' accounts.
export type Lean = 0 | 1 | 2
const TEXT_LEFT_OUT = 'The text is left out: the board is too large for the page.'

export const KIND_LABELS: Record<DecisionKind, string> = {
  plan: 'Phase plan',
  merge: 'Merge',
  design: 'Design change',
  release: 'Release',
  public: 'Make repo public',
  privacy: 'Privacy exception',
  dependency: 'New dependency',
  other: 'Decision',
}
const METHOD_WORDS: Record<MergeMethod, string> = {
  MERGE: 'merge commit',
  SQUASH: 'squash',
  REBASE: 'rebase',
}

// `waiting` is a session that works but waits for a long run of its own:
// it still works, so it looks like working and says why it is quiet.
// `hold` is the user's own hold. `blocked` cannot go on until something
// else happens; it is yellow so the wait is seen, as a turn of the user's is.
// `finished` has a complete plan and nothing open, which is good news;
// `verified` has its final check done too. Words only, no tick mark.
const BADGES: Record<BadgeKind, { label: string; tone: Tone }> = {
  you: { label: 'Your turn', tone: 'warn' },
  hold: { label: 'On hold', tone: 'dim' },
  waiting: { label: 'Working, own run', tone: 'accent' },
  working: { label: 'Working', tone: 'accent' },
  blocked: { label: 'Waits', tone: 'warn' },
  checks: { label: 'Checks run', tone: 'accent' },
  finished: { label: 'Plan complete', tone: 'good' },
  verified: { label: 'Plan verified', tone: 'good' },
  idle: { label: 'Idle', tone: 'dim' },
  error: { label: 'Problem', tone: 'bad' },
  unread: { label: 'Not read yet', tone: 'dim' },
}

// The badge the model worked out from facts. A row built without one goes
// by its status, as every row did before.
const badgeKind = (row: Row): BadgeKind =>
  row.badge ?? (row.isWaiting === true ? 'waiting' : row.status.state)
const SEGMENT_ORDER: readonly StepState[] = ['done', 'active', 'planned']
// What a step's block says when the pointer rests on it.
const STEP_WORDS: Record<StepState, string> = {
  done: 'merged',
  active: 'in progress or in review',
  planned: 'planned',
}

export const age = (atMs: number | null, nowMs: number): string => {
  if (atMs === null) return 'never'

  const seconds = Math.floor((nowMs - atMs) / 1000)
  if (seconds < 5) return 'now'
  if (seconds < 90) return `${seconds} s ago`

  const minutes = Math.round(seconds / 60)
  if (minutes < 90) return `${minutes} min ago`

  const hours = Math.round(minutes / 60)

  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`
}

// Three missed refreshes in a row means the value can no longer be trusted
// as current, so the pane says so instead of showing it as live.
export const isStale = (atMs: number | null, nowMs: number, everyMs: number): boolean =>
  atMs === null || nowMs - atMs > 3 * everyMs

const percent = (part: number, total: number): number =>
  total === 0 ? 0 : Math.round((100 * part) / total)

const pcTiles = (board: Dashboard, nowMs: number): Tile[] => {
  if (board.pc === null || isStale(board.pcAt, nowMs, PC_EVERY_MS)) {
    const missing = { value: 'n/a', sub: 'PC values unavailable', tone: 'warn' as const }

    return [
      { label: 'Memory free', ...missing },
      { label: 'CPU load', ...missing },
    ]
  }
  const read = age(board.pcAt, nowMs)

  return [
    {
      label: 'Memory free',
      value: `${board.pc.freeGb} GB`,
      sub: `of ${board.pc.totalGb} GB · ${read}`,
      tone: board.pc.freeGb < MEMORY_LOW_GB ? 'warn' : 'plain',
    },
    {
      label: 'CPU load',
      value: `${board.pc.cpu}%`,
      sub: read,
      tone: board.pc.cpu >= CPU_BUSY_PERCENT ? 'warn' : 'plain',
    },
  ]
}

const PRIORITY_OPTIONS: { value: Priority; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'first', label: 'Do first' },
  { value: 'hold', label: 'Hold' },
]

// How many repo sessions work against how many may. The sub-line says what
// the orchestrator may do next: start one more, or nothing, and why.
const sessionsTile = (slots: Slots, isAllHeld = false): Tile => {
  const isOver = slots.working > slots.cap
  const free = `${slots.free} slot${slots.free === 1 ? '' : 's'} free`

  return {
    label: 'Sessions working',
    value: `${slots.working} of ${slots.cap}`,
    sub: isAllHeld
      ? 'all held by you'
      : isOver
        ? 'over the cap'
        : !slots.mayStart
          ? (slots.reason ?? 'no new starts')
          : slots.isLoadKnown
            ? free
            : `${free} · PC load unknown`,
    tone: isAllHeld || isOver || !slots.mayStart ? 'warn' : 'plain',
  }
}

const isAllHeld = (board: Dashboard): boolean => (board.holds?.all ?? null) !== null

// How the tile names each kind of thing that waits: one, and several.
const NEED_WORDS: Record<NeedRow['kind'], readonly [string, string]> = {
  question: ['question', 'questions'],
  steps: ['list of steps', 'lists of steps'],
  merge: ['merge', 'merges'],
  publish: ['release', 'releases'],
  turn: ['other', 'others'],
}

// Lists in order. Only a list that waits for no other can be worked.
const workableLists = (board: Dashboard): Checklist[] =>
  (board.checklists ?? []).filter(list => list.after === undefined)
const waitingLists = (board: Dashboard): Checklist[] =>
  (board.checklists ?? []).filter(list => list.after !== undefined)
const waitOn = (board: Dashboard, list: Checklist) => waitOf(list, board.checklists ?? [], board.listEnds ?? [])

// The lists of one chain, open and ended, by their place.
const chainMembers = (board: Dashboard, chainId: string): (Checklist | ListEnd)[] => {
  const open = (board.checklists ?? []).filter(one => one.chain?.id === chainId)
  const ended = (board.listEnds ?? []).filter(
    one => one.chain?.id === chainId && !open.some(other => other.id === one.id),
  )

  return [...open, ...ended].sort((a, b) => (a.chain?.place ?? 0) - (b.chain?.place ?? 0))
}
const chainSize = (board: Dashboard, chainId: string): number =>
  Math.max(0, ...chainMembers(board, chainId).map(one => one.chain?.place ?? 0))
const listPlace = (board: Dashboard, list: Pick<Checklist, 'chain'>): string | null =>
  list.chain === undefined ? null : `list ${list.chain.place} of ${chainSize(board, list.chain.id)}`
const chainPlace = (board: Dashboard, list: Checklist): string | null =>
  list.chain === undefined ? null : `${list.chain.title}, ${listPlace(board, list)}`
// The open list that waits for this one, if any.
const nextListOf = (board: Dashboard, list: Checklist): string | null =>
  waitingLists(board).find(one => one.after === list.id)?.id ?? null

const chainLineOf = (board: Dashboard, one: Checklist | ListEnd, nowMs: number): ChainLine => {
  const base = { place: one.chain?.place ?? 1, title: one.title, project: one.project }
  if ('how' in one) {
    return { ...base, state: one.how === 'finished' ? 'done' : 'closed', words: `${one.how === 'finished' ? 'done' : 'closed'} ${age(one.at, nowMs)}`, checklist: null }
  }
  if (one.after === undefined) {
    return { ...base, state: 'now', words: `step ${activeIndex(one) + 1} of ${one.steps.length}`, checklist: one.id }
  }

  return { ...base, state: 'waits', words: `${plural(one.steps.length, 'step')} · ${waitWords(one, waitOn(board, one))}`, checklist: one.id }
}
const chainLines = (board: Dashboard, list: Checklist, nowMs: number): ChainLine[] =>
  list.chain === undefined
    ? [chainLineOf(board, list, nowMs)]
    : chainMembers(board, list.chain.id).map(one => chainLineOf(board, one, nowMs))

// A list that opened after waiting counts from then.
const listAge = (list: Checklist, nowMs: number): string =>
  list.openedAt === undefined ? `posted ${age(list.postedAt, nowMs)}` : `opened ${age(list.openedAt, nowMs)}`

// What a list that waits says, naming a list of another project by its
// project and title, as "Waits for alpha: Disk ready".
const waitPhrase = (board: Dashboard, list: Checklist): string => {
  const words = waitWords(list, waitOn(board, list), true)

  return `${words.charAt(0).toLowerCase()}${words.slice(1)}`
}

// GitHub did not answer the last reads: the status line says so, and no wait
// may take its place.
const isSilentRow = (row: Row): boolean => (row.missed ?? 0) >= MISSES_SAID

// The card's status line while all its hand work waits for another list,
// and nothing else has been said: it explains the "Waits" badge.
const handWaitStatus = (row: Row, board: Dashboard): string | null => {
  if (row.statusAt !== null || row.status.state !== 'idle' || isSilentRow(row)) return null
  if (workableLists(board).some(list => list.project === row.repo)) return null

  const first = waitingLists(board).find(list => list.project === row.repo)

  return first === undefined ? null : `Hand work ${waitPhrase(board, first)}`
}

// The card's status line while its plan leaves nothing to do now, and
// nothing else has been said: it explains the "Waits" badge. A step with a
// branch but no pull request reads as working, which says no more than idle.
const planWaitStatus = (row: Row): string | null => {
  if (row.statusAt !== null || row.badge !== 'blocked' || isSilentRow(row)) return null
  if (row.status.state !== 'idle' && !(row.status.state === 'working' && row.pr === null)) return null
  if (row.waitsOn === null || row.isWaitUnsure === true || row.group === 'hold') return null

  return row.workable === 0 || row.isNextWaiting === true ? `Waits for ${row.waitsOn}` : null
}

// What only the orchestrator can lift: a gate, a list closed unfinished, or
// a list before that is not known any more. One line each, for the queue.
const standingLines = (board: Dashboard): string[] =>
  waitingLists(board).flatMap(list => {
    const wait = waitOn(board, list)
    const who = list.chain === undefined ? `Checklist ${list.id}` : `Chain ${list.chain.id}`
    if (wait?.why === 'gate') {
      return [
        `${who} waits for your check of ${wait.after}: read it back with the steps tool (id ${list.chain?.id ?? wait.after}, read true), then call it with id ${list.id} and go true once you have judged the answers.`,
      ]
    }
    if (wait?.why === 'closed') {
      return [`${who} stands: ${wait.after} was closed before it was finished. Open ${list.id} with go true, or close it.`]
    }
    if (wait?.why === 'unknown') {
      return [`Checklist ${list.id} waits for ${wait.after}, which the dashboard no longer knows. Open it with go true, or close it.`]
    }

    return []
  })

// A chain that only the orchestrator can let go on: after a gate, after a
// list closed unfinished, or after a list no longer known. One grey line
// each, oldest first; it is not the user's to do, so it is never counted.
const heldOf = (board: Dashboard, nowMs: number): HeldLine[] => {
  const found: { line: HeldLine; since: number | null }[] = []
  // A list whose step a session fixes: not the user's to do until the fix
  // is in, which alerts them.
  for (const list of workableLists(board)) {
    const active = activeIndex(list)
    const fixing = list.steps[active]?.fixing
    if (fixing === undefined) continue

    const place = chainPlace(board, list)
    found.push({
      line: {
        key: `fixing:${list.id}`,
        label: 'Being fixed',
        project: list.project,
        text: `${place === null ? '' : `${place}: `}${list.title} · step ${active + 1} of ${list.steps.length}: ${fixing.text}`,
        age: `marked ${age(fixing.at, nowMs)}`,
        open: { project: list.project, at: `steps:${list.id}` },
      },
      since: fixing.at,
    })
  }
  const shown = new Set<string>()
  for (const list of waitingLists(board)) {
    const wait = waitOn(board, list)
    if (wait === null || wait.why === 'open' || wait.why === 'failed') continue
    const group = list.chain?.id ?? list.id
    if (shown.has(group)) continue
    shown.add(group)

    const chain = list.chain
    const head = chain === undefined ? `${list.project}: ${list.title}` : chain.title
    const self = chain === undefined ? 'it' : `list ${chain.place}`
    const before =
      wait.before === null
        ? wait.after
        : wait.before.place === null
          ? `${wait.before.project}: ${wait.before.title}`
          : `list ${wait.before.place}`
    const end = (board.listEnds ?? []).find(one => one.id === wait.after)
    const text =
      wait.why === 'gate'
        ? `${head}: ${self} waits for the orchestrator to check ${before}`
        : wait.why === 'closed'
          ? `${head} stands: ${before} was closed before it was finished`
          : `${head} stands: ${self} waits for ${wait.after}, which the dashboard no longer knows`
    found.push({
      line: {
        key: `held:${group}`,
        label: 'Orchestrator',
        project: list.project,
        text,
        age: end === undefined ? null : `${end.how} ${age(end.at, nowMs)}`,
        open: { project: list.project, at: chain === undefined ? `queued:${list.id}` : `chain:${chain.id}` },
      },
      since: end?.at ?? null,
    })
  }

  return found
    .sort((a, b) => (a.since ?? Number.POSITIVE_INFINITY) - (b.since ?? Number.POSITIVE_INFINITY))
    .map(one => one.line)
}

// The pull request numbers some words name: "#7", "pull request 7" or
// "PR 7". A bare number, such as "2 steps", names none.
const numbersNamed = (text: string): number[] =>
  [...text.matchAll(/(?:#|\bpull request\s+|\bPR\s+)(\d+)\b/gi)].map(found => Number(found[1]))

// Everything that waits for the user, in one list. What unblocks the most
// comes first: a project that others wait behind outweighs one that stands
// alone. Among equals, what has waited longest comes first; a merge or a
// release has no such time and follows the dated ones.
export const needsOf = (board: Dashboard, nowMs: number): NeedRow[] => {
  // What waits behind a project whose steps were not read is not known.
  const isRow = (repo: string): boolean =>
    board.rows.some(row => row.repo === repo && row.neverRead !== true)
  // A project holds up every other one that can do nothing until it merges:
  // its next open step, or every one, waits, and names this one. One that
  // can go on with its next step, or one on hold, is not held up by it now.
  const heldBy = (repo: string): number =>
    isRow(repo)
      ? board.rows.filter(
          row =>
            row.repo !== repo &&
            row.group === 'waiting' &&
            row.waitsOn?.startsWith(`${repo}: `) === true,
        ).length
      : 0
  const holdsOf = (repo: string): string | null => {
    const count = heldBy(repo)

    return count === 0 ? null : `${count} project${count === 1 ? ' waits' : 's wait'} behind ${repo}`
  }
  const found: { row: NeedRow; since: number | null }[] = []
  const add = (row: Omit<NeedRow, 'holds'>, since: number | null): void => {
    found.push({ row: { ...row, holds: holdsOf(row.project) }, since })
  }

  // A list whose step the orchestrator runs, or one being fixed, is not the
  // user's to do now: the first is on its card as running, the second is a
  // grey line (heldOf).
  for (const list of workableLists(board).filter(one => isUsersTurn(one, board.running ?? []))) {
    const active = activeIndex(list)
    const step = list.steps[active]
    const place = chainPlace(board, list)
    add(
      {
        kind: 'steps',
        label: 'Your steps',
        project: list.project,
        text:
          step === undefined
            ? list.title
            : `${place === null ? '' : `${place}: `}${list.title} · step ${active + 1} of ${list.steps.length}`,
        age: listAge(list, nowMs),
        open: { project: list.project },
      },
      list.openedAt ?? list.postedAt,
    )
  }
  for (const one of board.decisions) {
    if (one.answer !== null) continue
    add(
      {
        kind: 'question',
        label: KIND_LABELS[one.kind],
        project: one.project,
        text: one.question,
        age: `asked ${age(one.askedAt, nowMs)}`,
        open: { project: one.project, decision: one.id },
      },
      one.askedAt,
    )
  }
  // The pull requests of each project that have a merge row.
  const merged = new Map<string, number[]>()
  for (const row of board.rows) {
    for (const pull of row.pulls ?? []) {
      const isUnchecked = isOnlyUnchecked(pull.ready)
      if (pull.pr.hasConflicts || (!pull.ready.isReady && !isUnchecked)) continue
      merged.set(row.repo, [...(merged.get(row.repo) ?? []), pull.pr.number])
      add(
        {
          kind: 'merge',
          label: 'Merge',
          project: row.repo,
          text: `#${pull.pr.number} ${pull.pr.title}${isUnchecked ? ' (GitHub started no checks)' : ''}`,
          age: null,
          open: { project: row.repo },
        },
        null,
      )
    }
    if (row.draft?.checks === 'SUCCESS') {
      add(
        {
          kind: 'publish',
          label: 'Publish',
          project: row.repo,
          text: `Release ${row.draft.tagName}`,
          age: null,
          open: { project: row.repo },
        },
        null,
      )
    }
  }
  // A turn the orchestrator reported in its own words: without this row the
  // card would read "Your turn" and the list would not say why. It is left
  // out when a row above already says the same: a question or a list of
  // steps of that project, or its merge when the words are "ready to merge"
  // or name that pull request. A merge alone does not explain other words,
  // such as a sign-in to make.
  for (const row of board.rows) {
    if (row.status.state !== 'you' || row.statusAt === null) continue

    const others = found.filter(one => one.row.project === row.repo).map(one => one.row.kind)
    const named = numbersNamed(row.status.text)
    const isExplained =
      others.includes('question') ||
      others.includes('steps') ||
      (others.includes('merge') && saysReadyToMerge(row.status.text)) ||
      (merged.get(row.repo) ?? []).some(pr => named.includes(pr)) ||
      (others.includes('publish') && /\bpublish/i.test(row.status.text))
    if (isExplained) continue
    add(
      {
        kind: 'turn',
        label: 'Your turn',
        project: row.repo,
        text: row.status.text,
        age: `reported ${age(row.statusAt, nowMs)}`,
        open: { project: row.repo },
      },
      row.statusAt,
    )
  }

  return found
    .map((one, index) => ({ ...one, index, weight: heldBy(one.row.project) }))
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        (a.since ?? Number.POSITIVE_INFINITY) - (b.since ?? Number.POSITIVE_INFINITY) ||
        a.index - b.index,
    )
    .map(one => one.row)
}

const tilesOf = (board: Dashboard, nowMs: number): Tile[] => {
  const released = board.rows.filter(row => row.release !== null)
  // Only the release published last is named, so the tile stays one line.
  // A release without a readable date loses to any dated one.
  const publishedMs = (row: Row): number | null => {
    const ms = typeof row.releaseAt === 'string' ? Date.parse(row.releaseAt) : Number.NaN

    return Number.isFinite(ms) ? ms : null
  }
  const newest = released.reduce<Row | null>(
    (best, row) => (best === null || (publishedMs(row) ?? -Infinity) > (publishedMs(best) ?? -Infinity) ? row : best),
    null,
  )
  const newestAt = newest === null ? null : publishedMs(newest)
  const newestText =
    newest === null
      ? 'no release yet'
      : `newest: ${newest.repo} ${newest.release}${newestAt === null ? '' : `, ${age(newestAt, nowMs)}`}`
  // Nothing is claimed about a project GitHub has told nothing about yet.
  const read = board.rows.filter(row => row.neverRead !== true)
  const unread = board.rows.length - read.length
  const isNoneRead = read.length === 0 && unread > 0
  const notRead = { value: 'n/a', sub: 'not read yet' }
  const publicCount = read.filter(row => row.visibility === 'PUBLIC').length
  // The tile counts what the list "Needs you" shows, so the two can never
  // disagree, and names the kinds in the list's own words.
  const needs = needsOf(board, nowMs)
  const kinds = (Object.keys(NEED_WORDS) as NeedRow['kind'][]).flatMap(kind => {
    const count = needs.filter(one => one.kind === kind).length

    return count === 0 ? [] : [`${count} ${NEED_WORDS[kind][count === 1 ? 0 : 1]}`]
  })

  return [
    ...pcTiles(board, nowMs),
    sessionsTile(board.slots, isAllHeld(board)),
    {
      label: 'Steps merged',
      value: `${percent(board.merged, board.total)}%`,
      sub: `${board.merged} of ${board.total}${unread === 0 ? '' : `, ${unread} project${unread === 1 ? '' : 's'} not read yet`}`,
      ...(isNoneRead ? notRead : {}),
      tone: 'plain',
    },
    {
      label: 'Waiting on you',
      value: String(needs.length),
      sub: kinds.join(', ') || 'nothing',
      tone: needs.length > 0 ? 'warn' : 'plain',
    },
    // What all projects and the orchestrator used since Monday. The field is
    // optional in the type, so a board built without it has no such tile.
    ...(board.week ? [{ label: 'Tokens this week', ...board.week, tone: 'plain' as const }] : []),
    {
      label: 'Released',
      value: String(released.length),
      sub: newestText,
      ...(unread > 0 && released.length === 0 ? notRead : {}),
      tone: 'plain',
    },
    {
      label: 'Public repos',
      value: `${publicCount} of ${read.length}`,
      sub: `${read.length - publicCount} private`,
      ...(isNoneRead ? notRead : {}),
      tone: 'plain',
    },
    ...board.usage.map(
      (one): Tile => ({
        label: `Plan usage, ${one.name}`,
        value: `${one.percent}%`,
        // The app only learns this figure when the session gets a reply, so
        // it can be older than the rest of the page.
        sub: `${one.resets === undefined ? '' : `resets ${one.resets} · `}as of this session's last reply`,
        tone: one.percent >= USAGE_HIGH_PERCENT ? 'warn' : 'plain',
      }),
    ),
  ]
}

const USAGE_NAMES: Record<string, string> = {
  five_hour: '5-hour',
  seven_day: 'weekly',
  spend_limit: 'spend limit',
}
const WEEKDAYS: readonly string[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// A usage limit's kind as the app names it, in plain words. A weekly limit
// of one model ("seven_day_opus") names the model; a kind not known here
// still reads as words.
export const usageName = (kind: string): string => {
  const known = USAGE_NAMES[kind]
  if (known !== undefined) return known

  const words = (text: string): string => text.split('_').filter(Boolean).join(' ')
  const model = kind.startsWith('seven_day_') ? words(kind.slice('seven_day_'.length)) : ''
  if (model !== '') return `weekly, ${model.charAt(0).toUpperCase()}${model.slice(1)}`

  return words(kind) || 'unnamed'
}

// When a limit resets, as the weekday and 24-hour time on this PC's clock.
// `offsetMinutes` is what Date#getTimezoneOffset gives for that moment.
export const resetWords = (atMs: number, offsetMinutes: number): string => {
  const local = new Date(atMs - offsetMinutes * 60_000)
  const two = (value: number): string => String(value).padStart(2, '0')

  return `${WEEKDAYS[local.getUTCDay()] ?? ''} ${two(local.getUTCHours())}:${two(local.getUTCMinutes())}`
}

// Newest step first; the card shows a few and keeps the rest for a click.
const stepsOf = (row: Row, nowMs: number): Pick<Card, 'activity' | 'moreActivity'> => {
  const lines = [...row.activity].reverse().map(step => `${step.text} · ${age(step.at, nowMs)}`)

  return { activity: lines.slice(0, STEPS_SHOWN), moreActivity: lines.slice(STEPS_SHOWN) }
}

// The merge button and the line beside it. The confirm text is what the
// page shows before anything is merged, so it names exactly what will happen.
const mergeFor = (
  repo: string,
  pr: OpenPr | null,
  ready: Ready | null,
  mergeError: string | null,
): Pick<Card, 'merge' | 'mergeNote'> => {
  const failed = mergeError === null ? null : `Merge failed: ${mergeError}`
  if (pr === null) return { merge: null, mergeNote: failed }
  if (pr.hasConflicts) {
    return { merge: null, mergeNote: `#${pr.number} has conflicts and cannot be merged yet.` }
  }

  // The button reads "Merge" only when all four parts of the ready check
  // hold. Otherwise the user may still merge, and the confirm text names
  // every part that is missing or failed. When the one thing missing is
  // checks GitHub never started, the button says exactly that.
  const isReady = ready?.isReady === true
  const isUnchecked = isOnlyUnchecked(ready)
  const lines = (ready?.parts ?? [])
    .filter(part => isReady || part.state !== 'ok')
    .map(part => `${part.name}: ${part.text}.`)
  const verdict = isReady
    ? `Ready to merge. ${lines.join(' ')}`
    : isUnchecked
      ? 'NOT tested by GitHub: it started none of the checks of this pull request. Review, changelog and privacy hold.'
      : `NOT ready to merge. ${lines.join(' ') || 'Nothing has been checked.'}`

  return {
    merge: {
      repo,
      pr: pr.number,
      headOid: pr.headOid,
      label: isReady ? 'Merge' : isUnchecked ? 'Merge without checks' : 'Merge anyway',
      leads: isReady || isUnchecked,
      confirm: `Merge ${repo} #${pr.number} "${pr.title}" by ${pr.author}, from branch ${pr.branch}, into main (${METHOD_WORDS[pr.method]})? ${verdict}`,
    },
    mergeNote: failed,
  }
}

// The card's own button is for the first open pull request.
const mergeOf = (row: Row): Pick<Card, 'merge' | 'mergeNote'> =>
  mergeFor(row.repo, row.pr, row.ready, row.mergeError)

const readyLines = (ready: Ready | null): { state: PartState; text: string }[] =>
  (ready?.parts ?? []).map(part => ({ state: part.state, text: `${part.name}: ${part.text}` }))

const lacksOf = (row: Row): Card['lacks'] => {
  const parts = row.pr === null ? [] : (row.ready?.parts ?? [])
  const wait = parts.find(part => part.name === WAITS_FOR)
  const namesOf = (state: PartState): string[] =>
    parts.filter(part => part.state === state && part !== wait).map(part => part.name.toLowerCase())
  const failed = namesOf('failed')
  const missing = namesOf('missing')
  if (wait === undefined && failed.length === 0 && missing.length === 0) return null

  return { waits: wait === undefined ? null : `waits for ${wait.text}`, failed, missing }
}

// One line on the card for the open pull requests behind the first one.
const otherPullsOf = (row: Row): string | null => {
  const others = (row.pulls ?? []).slice(1)
  if (others.length === 0) return null

  const words = others.map(
    one =>
      `#${one.pr.number} ${
        one.pr.hasConflicts
          ? 'has conflicts'
          : one.ready.isReady
            ? 'ready to merge'
            : isOnlyUnchecked(one.ready)
              ? 'all done except checks'
              : 'not ready'
      }`,
  )

  return `${others.length} more open: ${words.join(', ')}`
}

const NOT_READ = 'steps not read yet'

// A wait that is not certain is not called one.
const waitText = (wait: string, isUnsure: boolean): string =>
  isUnsure ? `may wait for ${wait} (not read yet)` : `waits for ${wait}`

// What is left of a project's plan, and what holds it up. A hold says since
// when, where the board knows it.
const leftOf = (row: Row, board: Dashboard, nowMs: number): Pick<Card, 'left' | 'waits'> => {
  const heldAt = board.holds?.projects[row.repo]?.at
  // Its progress line says that the steps were not read; how many are left,
  // and what they wait for, is not known.
  const onHold = `on hold${heldAt === undefined ? '' : ` (${age(heldAt, nowMs)})`}`
  if (row.neverRead === true) return { left: row.group === 'hold' ? onHold : null, waits: null }

  const steps = `${row.left} step${row.left === 1 ? '' : 's'} left`
  const left =
    row.group === 'finished'
      ? row.isVerified === true
        ? 'plan verified'
        : 'plan complete'
      : row.group === 'hold'
        ? `${steps}, ${onHold}`
        : steps
  const waits =
    row.waitsOn === null || row.group === 'finished' || row.group === 'hold'
      ? null
      : row.workable === 0
        ? waitText(row.waitsOn, row.isWaitUnsure === true)
        : `${row.isNextWaiting === true ? 'the next' : 'a step'} ${waitText(row.waitsOn, row.isWaitUnsure === true)}`

  return { left, waits }
}

const HISTORY_WORDS: Record<HistoryKind, string> = {
  step: 'Step',
  answer: 'Your answer',
  merge: 'Merge',
  request: 'Request',
  message: 'Your message',
  note: 'Note',
  hand: 'Your step',
  release: 'Release',
}

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`

// What the window says about the shown pull request: the session's own text,
// what it changes, and what the review found.
const pullFor = (
  pr: OpenPr,
  look: PrLook | null,
  findings: string[],
  lean: Lean,
): NonNullable<Card['detail']['pull']> => {
  const hidden = look === null ? 0 : look.fileCount - look.files.length

  return {
    title: `#${pr.number} ${pr.title}`,
    // A board that is too large leaves the pull request's own text out
    // first, and says so: "no text" would be wrong.
    summary: look === null || look.body === '' ? null : lean >= 1 ? TEXT_LEFT_OUT : look.body,
    total:
      look === null
        ? null
        : `${plural(look.fileCount, 'file')} changed, +${look.additions} -${look.deletions} lines`,
    files: (look?.files ?? []).map(file => ({
      path: file.path,
      change: `+${file.additions} -${file.deletions}`,
    })),
    more: hidden > 0 ? `and ${plural(hidden, 'more file')}` : null,
    findings,
  }
}

const pullOf = (row: Row, lean: Lean): Card['detail']['pull'] =>
  row.pr === null ? null : pullFor(row.pr, row.look, row.findings, lean)

// The open pull requests behind the first one, each with what the card and
// the window show for the first: the look into it, its ready lines and its
// own merge button.
const morePullsOf = (row: Row, lean: Lean): Card['detail']['morePulls'] =>
  (row.pulls ?? []).slice(1).map(one => ({
    ...pullFor(one.pr, one.look, one.findings, lean),
    ready: readyLines(one.ready),
    ...mergeFor(row.repo, one.pr, one.ready, one.mergeError),
  }))

// A request that waits for the user stands out; one that is done or dropped
// steps back.
const REQUEST_TONES: Record<RequestState, Tone> = {
  saved: 'plain',
  planning: 'accent',
  plan: 'warn',
  approved: 'accent',
  built: 'good',
  dropped: 'dim',
}

const requestLine = (one: FeatureRequest, nowMs: number): RequestLine => ({
  id: one.id,
  text: one.text,
  state: requestWords[one.state],
  tone: REQUEST_TONES[one.state],
  age: `asked ${age(one.askedAt, nowMs)}`,
  note: one.note,
})

const requestsFor = (board: Dashboard, repo: string): FeatureRequest[] =>
  (board.requests ?? []).filter(one => one.project === repo).sort((a, b) => b.askedAt - a.askedAt)

const requestsOf = (board: Dashboard, repo: string, nowMs: number): RequestLine[] =>
  requestsFor(board, repo).map(one => requestLine(one, nowMs))

// The open ideas of one project ("*" is the setup itself), oldest first, as
// they were offered.
const ideasOf = (board: Dashboard, project: string, nowMs: number): IdeaCard[] =>
  (board.ideas ?? [])
    .filter(one => one.project === project)
    .sort((a, b) => a.askedAt - b.askedAt)
    .map(one => ({ id: one.id, title: one.title, text: one.text, age: `offered ${age(one.askedAt, nowMs)}` }))

const ideaWords = (count: number): string | null =>
  count === 0 ? null : `${count} idea${count === 1 ? '' : 's'}`

// What the project's window shows beyond its card: what the project is, its
// plan as a track in the plan's own order, and what it did, newest first.
// A board that would be too large for the page leaves out long texts, as
// few as make it fit: at level 1 the pull requests' own texts, at level 2
// also what the plan text says and the sessions' accounts of their steps.
const detailOf = (row: Row, nowMs: number, board: Dashboard, lean: Lean): Omit<Card['detail'], 'views'> => ({
  requests: requestsOf(board, row.repo, nowMs),
  ideas: ideasOf(board, row.repo, nowMs),
  pull: pullOf(row, lean),
  morePulls: morePullsOf(row, lean),
  summary: row.summary,
  track: row.steps.map(step => {
    const pr = step.pr === null ? '' : `, #${step.pr}`
    const isWaiting = step.state !== 'done' && step.waits !== undefined

    return {
      state: isWaiting ? 'waiting' : step.state,
      name: step.name,
      note: isWaiting ? waitText(step.waits ?? '', step.isWaitUnsure === true) : `${STEP_WORDS[step.state]}${step.state === 'active' ? pr : ''}`,
      detail: lean >= 2 ? null : (step.detail ?? null),
      stats: step.stats ?? [],
    }
  }),
  planIntro: lean >= 2 ? null : (row.planIntro ?? null),
  planExtras: lean >= 2 ? [] : (row.planExtras ?? []),
  history: row.history.map((line, index) => ({
    at: line.at,
    kind: HISTORY_WORDS[line.kind],
    text: line.text,
    age: age(line.at, nowMs),
    isNew: row.seenAt !== null && isNews(line) && line.at > row.seenAt,
    // Only the newest entries carry their account: the older lines of a
    // long history would make the board too large.
    detail: lean >= 2 || index >= DETAILS_SHOWN ? null : (line.detail ?? null),
    stats: row.historyStats?.[index] ?? [],
  })),
  totals: row.totals ?? null,
  week: row.week ?? null,
  hasOlder: row.hasOlder,
})

// A drafted release may be published from the page only when the checks of
// its tag's commit passed; otherwise the card says what stands in the way.
// Failed checks of which GitHub is known to have started no job say so.
const draftOf = (repo: string, draft: Draft): NonNullable<Card['draft']> => {
  const tag = draft.tagName
  const note =
    draft.checks === 'SUCCESS'
      ? null
      : draft.checks === 'FAILURE' || draft.checks === 'ERROR'
        ? draft.hasStarted === false
          ? `Release ${tag} is drafted, but GitHub started no checks for it.`
          : `Release ${tag} is drafted, but its checks failed.`
        : draft.checks === null
          ? `Release ${tag} is drafted; its checks are not known, so it cannot be published from here.`
          : `Release ${tag} is drafted; its checks are still running.`

  return {
    repo,
    tag,
    label: `Publish ${tag}`,
    canPublish: note === null,
    note,
    confirm: `Publish the drafted release ${tag} of ${repo} on GitHub? Everyone who can see the repo then sees it, and it cannot be taken back from here.`,
  }
}

// A session as the app showed it. "Last active" was true when the list was
// read; the age of the reading stands beside it wherever this is shown.
const sessionWords = (session: AppSession, nowMs: number): string =>
  session.state === 'idle' && session.lastActivityAt !== null
    ? `idle, last active ${age(session.lastActivityAt, nowMs)}`
    : session.state

// A reading from before a restart of the dashboard is old whatever its age:
// the restart itself may have stopped what it calls running.
const readWords = (report: SessionsReport, nowMs: number): string => {
  const isOld = report.wasRestored === true || nowMs - report.at > SESSIONS_STALE_MS

  return `read ${age(report.at, nowMs)}${isOld ? ', may have changed' : ''}`
}

// The line on a project's card: its session that works, or else the one
// that was active last, and how many more it has.
const sessionLine = (board: Dashboard, repo: string, nowMs: number): string | null => {
  const report = board.sessions
  if (report === undefined) return null

  const [first, ...more] = sessionsOf(report, repo)
  const said =
    first === undefined
      ? 'No open session'
      : `Session ${sessionWords(first, nowMs)}${more.length === 0 ? '' : ` (+${more.length} more)`}`

  return `${said} · ${readWords(report, nowMs)}`
}

const sessionOf = (board: Dashboard, repo: string, nowMs: number): Pick<Card, 'session'> => {
  const line = sessionLine(board, repo, nowMs)

  return line === null ? {} : { session: line }
}

const straySection = (board: Dashboard, nowMs: number): Section[] => {
  const report = board.sessions
  if (report === undefined) return []

  return section(
    `Sessions without a project · ${readWords(report, nowMs)}`,
    straySessions(
      report,
      board.rows.map(row => row.repo),
    ).map(session => `${session.title}: ${sessionWords(session, nowMs)}`),
  )
}

// How many review findings a pull request's block shows before "All N findings".
const FINDINGS_SHOWN = 3
const MARKS: Record<PartState, string> = { ok: '✓', failed: '✗', missing: '–' }

// Where the plan stands, in one line under the head's track: the step in
// work and its place, or what blocks the project, or that it is complete.
const captionOf = (row: Row, board: Dashboard, nowMs: number): string => {
  if (row.neverRead === true) return 'Steps not read yet'

  const merged = `${row.merged} of ${row.total} merged`
  if (row.group === 'finished') return `${row.isVerified === true ? 'Plan verified' : 'Plan complete'}, ${merged}`
  if (row.group !== 'hold' && (row.workable === 0 || row.isNextWaiting === true) && row.waitsOn !== null) {
    const wait = waitText(row.waitsOn, row.isWaitUnsure === true)

    return `${wait.charAt(0).toUpperCase()}${wait.slice(1)}, ${merged}`
  }
  if (row.steps.length === 0) return 'No plan steps yet'

  const active = row.steps.findIndex(step => step.state === 'active')
  const at = active >= 0 ? active : row.steps.findIndex(step => step.state !== 'done')
  const step = row.steps[at]
  if (step === undefined) return merged

  const heldAt = board.holds?.projects[row.repo]?.at
  const hold =
    row.group === 'hold' ? `, on hold${heldAt === undefined ? '' : ` since ${age(heldAt, nowMs)}`}` : ''

  return `${active >= 0 ? '' : 'Next: '}${step.name}, step ${at + 1} of ${row.steps.length}${hold}`
}

// The project's questions and lists of hand work, oldest first, as the list
// "Needs you" orders them within one project.
const waitsOf = (board: Dashboard, repo: string, nowMs: number): WaitRow[] => {
  const found: { row: WaitRow; since: number }[] = []
  for (const list of workableLists(board)) {
    if (list.project !== repo) continue

    const active = activeIndex(list)
    const step = list.steps[active]
    found.push({
      row: {
        key: `steps:${list.id}`,
        kind: 'steps',
        label:
          step?.fixing !== undefined
            ? 'Being fixed'
            : isUsersTurn(list, board.running ?? [])
              ? 'Your steps'
              : 'Running',
        // The step's own text stands once, on the card under this row.
        text: step === undefined ? list.title : `${list.title} · step ${active + 1} of ${list.steps.length}`,
        age: listAge(list, nowMs),
        checklist: list.id,
        chainTitle: list.chain?.title ?? null,
        chain: list.chain === undefined ? null : chainLines(board, list, nowMs),
      },
      since: list.openedAt ?? list.postedAt,
    })
  }
  // A chain whose list in front belongs to another project, or that stands,
  // shows here as one greyed block for the lists of this project in it.
  const shown = new Set<string>()
  for (const list of waitingLists(board)) {
    if (list.project !== repo) continue
    const group = list.chain?.id ?? list.id
    if (shown.has(group)) continue
    shown.add(group)
    if (list.chain !== undefined) {
      const chainId = list.chain.id
      const front = workableLists(board).find(one => one.chain?.id === chainId)
      if (front?.project === repo) continue
    }
    found.push({
      row: {
        key: list.chain === undefined ? `queued:${list.id}` : `chain:${list.chain.id}`,
        kind: 'queued',
        label: 'Waits',
        text: `${list.chain === undefined ? '' : `${list.chain.title}: `}${list.title} ${waitPhrase(board, list)}`,
        age: `posted ${age(list.postedAt, nowMs)}`,
        chainTitle: list.chain?.title ?? null,
        chain: chainLines(board, list, nowMs),
      },
      since: list.postedAt,
    })
  }
  for (const one of board.decisions) {
    if (one.project !== repo || one.answer !== null) continue

    found.push({
      row: {
        key: `question:${one.id}`,
        kind: 'question',
        label: KIND_LABELS[one.kind],
        text: one.question,
        age: `asked ${age(one.askedAt, nowMs)}`,
        decision: one.id,
      },
      since: one.askedAt,
    })
  }

  return found.sort((a, b) => a.since - b.since).map(one => one.row)
}

const pullBlockOf = (
  repo: string,
  pr: OpenPr,
  ready: Ready | null,
  findings: string[],
  merge: Card['merge'],
  source: number,
): PullBlock => {
  const parts = ready?.parts ?? []
  const ordered = [...parts.filter(part => part.name === WAITS_FOR), ...parts.filter(part => part.name !== WAITS_FOR)]

  return {
    key: `${repo}#${pr.number}`,
    source,
    ready: ordered.map(part => ({
      state: part.state,
      mark: MARKS[part.state],
      text: part.name === WAITS_FOR ? `waits for ${part.text}` : `${part.name.toLowerCase()}: ${part.text}`,
    })),
    isReady: merge?.label === 'Merge',
    leads: merge?.leads === true,
    findingsShown: Math.min(findings.length, FINDINGS_SHOWN),
    allFindings: findings.length > FINDINGS_SHOWN ? `All ${findings.length} findings` : null,
  }
}

// The phrases stats.ts writes for a step or an entry, sorted by where the
// window shows them: the time and the rounds on the line, the rest inside.
const splitStats = (
  stats: string[],
): { took: string | null; rounds: string | null; more: string[]; tokens: string | null } => {
  let took: string | null = null
  let rounds: string | null = null
  let tokens: string | null = null
  const more: string[] = []
  for (const phrase of stats) {
    if (phrase.startsWith('out ')) tokens = phrase
    else if (phrase.startsWith('took ')) took = phrase.slice('took '.length)
    else if (phrase.endsWith(' so far')) took = phrase
    else if (/ review rounds?$/.test(phrase)) rounds = phrase
    else more.push(phrase)
  }

  return { took, rounds, more, tokens }
}

const weekWords = (week: Row['weekNumbers']): string => {
  if (week === undefined) return 'Nothing counted this week yet.'

  const parts = [
    `${plural(week.steps, 'step')} finished`,
    ...(week.worked === null ? [] : [`worked ${week.worked}`]),
    ...(week.waited === null ? [] : [`waited for you ${week.waited}`]),
    ...(week.out === null ? [] : [`${week.out} tokens out`]),
  ]

  return `This week: ${parts.join(', ')}.`
}

const isClosed = (one: FeatureRequest): boolean => one.state === 'built' || one.state === 'dropped'

const windowViews = (row: Row, base: CardBase, board: Dashboard, nowMs: number): WindowViews => {
  const detail = base.detail
  const waits = waitsOf(board, row.repo, nowMs)
  const pulls = [
    ...(row.pr === null ? [] : [pullBlockOf(row.repo, row.pr, row.ready, row.findings, base.merge, 0)]),
    ...(row.pulls ?? []).slice(1).map((one, index) =>
      pullBlockOf(row.repo, one.pr, one.ready, one.findings, detail.morePulls[index]?.merge ?? null, index + 1),
    ),
  ]
  const newest = detail.history[0]
  const plan = detail.track.map(
    (step): PlanLine => ({
      key: step.name,
      state: step.state,
      name: step.name,
      words: step.note,
      ...splitStats(step.stats),
      hasText: step.detail !== null,
    }),
  )
  const requests = requestsFor(board, row.repo)
  const closed = requests.filter(isClosed)
  const closedCount = (state: 'built' | 'dropped'): string[] => {
    const count = closed.filter(one => one.state === state).length

    return count === 0 ? [] : [`${count} ${state}`]
  }
  const open = requests.filter(one => !isClosed(one)).map(one => one.id)
  const release =
    base.draft === undefined
      ? null
      : {
          title: `Release ${base.draft.tag}`,
          canPublish: base.draft.canPublish,
          note: base.draft.note,
          publishNote: base.publishNote ?? null,
        }
  const problems = [
    ...(row.pr === null && base.mergeNote !== null ? [base.mergeNote] : []),
    ...(base.draft === undefined && base.publishNote !== undefined ? [base.publishNote] : []),
  ]
  // "Nothing waits" only when nothing else in the view says otherwise: no
  // release to publish and no click that failed.
  const isQuiet =
    waits.length === 0 &&
    pulls.length === 0 &&
    problems.length === 0 &&
    release?.canPublish !== true &&
    (release?.publishNote ?? null) === null

  return {
    head: { caption: captionOf(row, board, nowMs) },
    now: {
      // What the list "Needs you" holds for this project, beside a turn
      // the head's status already says.
      count: needsOf(board, nowMs).filter(one => one.project === row.repo && one.kind !== 'turn').length,
      waits,
      openFirst: waits.length === 1 ? (waits[0]?.key ?? null) : null,
      pulls,
      release,
      problems,
      session: base.session ?? null,
      empty: !isQuiet
        ? null
        : {
            text:
              row.neverRead === true
                ? 'Nothing is known to wait for you in this project. Its pull requests were not read from GitHub yet.'
                : 'Nothing waits for you in this project, and no pull request is open.',
            last: newest === undefined ? null : { kind: newest.kind, text: newest.text, age: newest.age },
          },
    },
    plan: {
      note: row.note,
      // "1 of 3 merged" says it; the percentage beside it would say it twice.
      facts: [base.progress.replace(/, [0-9]+%$/, ''), base.left, base.waits].filter(part => part !== null).join(', '),
      lines: plan,
      openFirst: plan.find(line => line.state === 'active')?.key ?? null,
      extras:
        detail.planExtras.length === 0
          ? null
          : `Also in the plan text: ${detail.planExtras.map(extra => extra.name).join(', ')}`,
      empty:
        plan.length > 0
          ? null
          : row.neverRead === true
            ? 'The steps were not read from GitHub yet.'
            : 'This project has no plan steps yet.',
    },
    history: {
      week: weekWords(row.weekNumbers),
      allTime: [
        ...(detail.totals === null ? [] : [`Counted for ${detail.totals.since}: ${detail.totals.tokens}.`]),
        ...(detail.week === null ? [] : [detail.week]),
      ],
      lines: detail.history.map(line => {
        const figures = splitStats(line.stats)

        return { took: figures.took, tokens: figures.tokens, hasAccount: line.detail !== null }
      }),
      hasOlder: detail.hasOlder,
      empty: detail.history.length === 0 ? 'Nothing recorded yet.' : null,
    },
    requests: {
      count: open.length + detail.ideas.length,
      open,
      closed: closed.map(one => one.id),
      closedWords: closed.length === 0 ? null : [...closedCount('built'), ...closedCount('dropped')].join(', '),
      ideas: detail.ideas.map(idea => idea.id),
      ideasWords: detail.ideas.length === 0 ? null : `${plural(detail.ideas.length, 'idea')} from its session`,
      empty: requests.length === 0 ? 'No request yet. Ask for one above.' : null,
    },
  }
}

// A card without the window's views, which are made from it.
type CardBase = Omit<Card, 'detail'> & { detail: Omit<Card['detail'], 'views'> }

const cardOf = (row: Row, nowMs: number, index: number, board: Dashboard, lean: Lean): Card => {
  const base = cardBase(row, nowMs, index, board, lean)

  return { ...base, detail: { ...base.detail, views: windowViews(row, base, board, nowMs) } }
}

const cardBase = (row: Row, nowMs: number, index: number, board: Dashboard, lean: Lean): CardBase => ({
  unread: row.unread,
  detail: detailOf(row, nowMs, board, lean),
  rank: `#${index + 1}`,
  ...leftOf(row, board, nowMs),
  priority: { value: row.priority, options: PRIORITY_OPTIONS },
  ready: readyLines(row.ready),
  lacks: lacksOf(row),
  repo: row.repo,
  meta: `${row.visibility.toLowerCase()}${row.release === null ? '' : `, ${row.release} out`}`,
  badge: BADGES[badgeKind(row)],
  ...(badgeKind(row) === 'finished' || badgeKind(row) === 'verified' ? { isFinished: true as const } : {}),
  segments: SEGMENT_ORDER.flatMap(state =>
    row.steps
      .filter(step => step.state === state)
      .map(step => ({
        state,
        title: `${step.name}: ${STEP_WORDS[state]}${step.pr === null ? '' : ` (#${step.pr})`}`,
      })),
  ),
  progress:
    row.neverRead === true
      ? NOT_READ
      : `${row.merged} of ${row.total} merged, ${percent(row.merged, row.total)}%`,
  status: handWaitStatus(row, board) ?? planWaitStatus(row) ?? row.status.text,
  statusAge:
    row.statusAt === null
      ? null
      : `${row.isWaiting === true ? 'waiting since' : 'reported'} ${age(row.statusAt, nowMs)}`,
  note: row.note,
  ...stepsOf(row, nowMs),
  ...mergeOf(row),
  ...(row.draft === undefined ? {} : { draft: draftOf(row.repo, row.draft) }),
  ...(row.publishError === undefined ? {} : { publishNote: `Publish failed: ${row.publishError}` }),
  ...sessionOf(board, row.repo, nowMs),
  otherPulls: otherPullsOf(row),
  ideas: ideaWords(ideasOf(board, row.repo, nowMs).length),
})

const section = (title: string, items: string[], tone: Tone = 'plain'): Section[] =>
  items.length === 0 ? [] : [{ title, items, tone }]

// What the orchestrator reads before it starts or resumes a session: the
// same order, slots and load the page shows, as plain lines.
// How the last alert went, in one line. The orchestrator cannot see the
// phone, so this is how it learns whether alerts arrive.
// An answer of the app on one line, never longer than 100 characters; a
// cut one ends in "…" so it is not read as all the app said.
export const answerLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()

  return line.length > 100 ? `${line.slice(0, 99)}…` : line
}

// What the app answered to the push, as the end of a line; empty without one.
const answered = (state: AlertState): string =>
  state.answer === undefined || state.answer === '' ? '' : ` The app answered: "${answerLine(state.answer)}"`

export const alertWords = (state: AlertState, nowMs: number): string => {
  const which = `Alerts: the last one (${JSON.stringify(state.title)}, ${age(state.at, nowMs)})`

  // Only what the app confirmed is claimed.
  if (state.way === 'push') return `${which} went out as a push, confirmed by the app.${answered(state)}`
  if (state.way === 'present') return `${which} was not pushed: you were at the app.${answered(state)}`

  return `${which} was not sent: no push (${state.push ?? 'not said why'}).${answered(state)}`
}

// The same for the user, in the page's foot: alerts that do not arrive are
// noticed there, and not by missing one.
export const alertsLine = (state: AlertState | null, nowMs: number): { text: string; tone: Tone } => {
  if (state === null) return { text: 'No alert has gone out since the dashboard started.', tone: 'dim' }

  const which = `Last alert: ${JSON.stringify(state.title)}, ${age(state.at, nowMs)}`
  const why = (reason: string | null): string => reason ?? 'not said why'
  // A test alert is clicked to see whether alerts arrive, so its answer is worth
  // the room; any other keeps the foot short (the queue tool has it).
  const said = state.isTest === true ? answered(state) : ''

  if (state.way === 'push') return { text: `${which}, sent as a push; the app confirmed it.${said}`, tone: 'dim' }
  // The test button is clicked at the app, so its push is skipped: the foot
  // says how to test the phone instead.
  if (state.way === 'present') {
    const how =
      state.isTest === true
        ? 'the app sends no push while you are at it. To test your phone, ask the orchestrator for a test push while you are away from the app.'
        : 'you were at the app.'

    return { text: `${which}, not pushed: ${how}${said}`, tone: 'dim' }
  }

  return { text: `${which}, not sent to your phone: ${why(state.push)}.${said}`, tone: 'warn' }
}

// The page goes by this, not by its own clicks: a click the dashboard did
// not take (within the 30 seconds) then claims nothing on the page.
const testWaitOf = (testAlertAt: number | null, nowMs: number): { testWaitMs?: number } => {
  const wait = testAlertWait(testAlertAt, nowMs)

  return wait > 0 ? { testWaitMs: wait } : {}
}

export const queueText = (
  board: Dashboard,
  nowMs: number,
  isQuiet: boolean,
  lastAlert: AlertState | null = null,
): string => {
  const order = board.rows.map((row, index) => {
    const { left, waits } = leftOf(row, board, nowMs)
    const unknown = row.neverRead === true ? NOT_READ : null
    const what = [row.priority === 'first' ? 'do first' : null, unknown, left, waits]
      .filter(part => part !== null)
      .join(', ')

    // The same word the card's badge stands for, so the page and this list
    // never say two things about one project.
    return `${index + 1}. ${row.repo}: ${what} (${badgeKind(row)})`
  })
  const isPcKnown = board.pc !== null && !isStale(board.pcAt, nowMs, PC_EVERY_MS)
  const unplanned = (board.requests ?? [])
    .filter(one => one.state === 'saved')
    .map(one => `${one.project} ${one.id}`)
  const asked = (board.proposals ?? []).map(one => `${one.name} (${one.id})`)
  const allHeldAt = board.holds?.all ?? null
  const onHold = board.rows.filter(row => row.priority === 'hold').map(row => row.repo)
  const unread = board.rows.filter(row => row.neverRead === true).map(row => row.repo)
  const behind = board.rows.filter(row => row.isWaitUnsure === true).map(row => row.repo)
  const behindWords =
    behind.length === 0
      ? ''
      : `, and so may that of what waits for ${unread.length === 1 ? 'it' : 'them'}: ${behind.join(', ')}`

  return [
    // First, so that it cannot be missed: the user's hold beats the order.
    ...(allHeldAt === null
      ? []
      : [
          `ALL SESSIONS ARE HELD by the user (set ${age(allHeldAt, nowMs)}): start or resume nothing, also not after a restart, until the user lets sessions run.`,
        ]),
    'Order of work (the first goes next):',
    ...order,
    // Hand work in order that only the orchestrator can let go on.
    ...standingLines(board),
    ...(unread.length === 0
      ? []
      : [
          `Not read from GitHub yet: ${unread.join(', ')}. ${unread.length === 1 ? 'Its place' : 'Their places'} in this order may be wrong${behindWords}.`,
        ]),
    ...(onHold.length === 0
      ? []
      : [`On hold by the user, start or resume nothing for: ${onHold.join(', ')}.`]),
    `Sessions working: ${board.slots.working} of ${board.slots.cap}; ${sessionsTile(board.slots, allHeldAt !== null).sub}.`,
    isPcKnown && board.pc !== null
      ? `PC: CPU ${board.pc.cpu}%, ${board.pc.freeGb} GB free, read ${age(board.pcAt, nowMs)}.`
      : 'PC: load unknown.',
    ...(board.slots.isMemoryLow
      ? ['Memory is low (under 2 GB free): archive sessions that have nothing to do.']
      : []),
    // What the user asked for on the page and nobody has taken up yet.
    ...(unplanned.length === 0 ? [] : [`Requests not planned yet: ${unplanned.join(', ')}.`]),
    ...(asked.length === 0 ? [] : [`New projects asked for: ${asked.join(', ')}.`]),
    ...(lastAlert === null ? [] : [alertWords(lastAlert, nowMs)]),
    `Wake-ups: ${isQuiet ? 'off (quiet)' : 'on'}.`,
  ].join('\n')
}

// What a run left on its step, in words. The Terminal panel reports no exit
// code, so a line typed there is for the user to judge.
const resultTitle = (exitCode: number | null): string =>
  exitCode === null
    ? 'Typed into the Terminal panel'
    : exitCode === 0
      ? 'Finished (exit code 0)'
      : `Failed (exit code ${exitCode})`

const extrasView = (step: HandStep): { warn: string | null; expect: string | null; takes: string | null } => ({
  warn: step.warn ?? null,
  expect: step.expect ?? null,
  takes: step.takes ?? null,
})

// Lists that wait, to read ahead: no state to set and nothing to run, so a
// page from before chains, which reads only `steps`, offers no button for them.
const queuedOf = (board: Dashboard): QueuedCard[] =>
  waitingLists(board).map(list => ({
    id: list.id,
    project: list.project,
    title: list.title,
    waits: waitWords(list, waitOn(board, list)),
    chain: chainPlace(board, list),
    place: listPlace(board, list),
    nextList: nextListOf(board, list),
    steps: list.steps.map((step, index) => ({
      number: index + 1,
      text: step.text,
      command: step.command ?? null,
      where: step.where ?? null,
      asks: step.asks ?? null,
      cannotUndo: step.cannotUndo === true,
      ...extrasView(step),
    })),
  }))

// The kept end of the list's chain, from before it.
const beforeOf = (board: Dashboard, list: Checklist, nowMs: number, lean: Lean): StepsCard['before'] => {
  const chain = list.chain
  const end =
    chain === undefined || lean >= 1
      ? undefined
      : (board.listEnds ?? []).find(
          one => one.steps !== undefined && one.chain?.id === chain.id && one.chain.place < chain.place,
        )
  if (end?.steps === undefined) return null

  return {
    id: end.id,
    title: end.title,
    place: listPlace(board, end),
    ended:
      end.how === 'finished'
        ? `Finished ${age(end.at, nowMs)}`
        : `Closed ${age(end.at, nowMs)}, before it was finished`,
    steps: end.steps.map((step, index) => ({
      number: index + 1,
      state: step.state,
      text: step.text,
      ...extrasView(step),
      note: step.note ?? null,
      userNote: step.state === 'failed' ? (step.userNote ?? null) : null,
      asks: step.asks ?? null,
      answer: step.state === 'done' ? (step.answer ?? null) : null,
      command: step.command ?? null,
      where: step.where ?? null,
      cannotUndo: step.cannotUndo === true,
    })),
  }
}

const handWorkOf = (board: Dashboard, nowMs: number, lean: Lean): StepsCard[] =>
  workableLists(board).map(list => {
    const active = activeIndex(list)

    return {
      id: list.id,
      project: list.project,
      title: list.title,
      chain: chainPlace(board, list),
      place: listPlace(board, list),
      nextList: nextListOf(board, list),
      before: beforeOf(board, list, nowMs, lean),
      // The page offers "Did not work" only when the dashboard takes it.
      canFail: true,
      progress: `Step ${active + 1} of ${list.steps.length}`,
      steps: list.steps.map((step, index) => ({
        number: index + 1,
        state: step.state,
        where: step.where ?? null,
        text: step.text,
        ...extrasView(step),
        note: step.note ?? null,
        // Shown while the step stands as not working; afterwards it is only
        // a record in the store.
        userNote: step.state === 'failed' ? (step.userNote ?? null) : null,
        asks: step.asks ?? null,
        asksLines: step.asks === undefined ? null : (step.asksLines ?? guessAnswerLines(step.asks)),
        // Only on a done step: one the orchestrator set back waits for a new answer.
        answer: step.state === 'done' ? (step.answer ?? null) : null,
        keepAsks: step.keepAsks === true,
        command: step.command ?? null,
        fingerprint:
          step.command === undefined ? null : fingerprintOf(list.id, index + 1, step.command),
        cannotUndo: step.cannotUndo === true,
        isActive: index === active,
        isRunning: (board.running ?? []).includes(`${list.id}:${index + 1}`),
        fixing: step.fixing?.text ?? null,
        result:
          step.result === undefined
            ? null
            : {
                title: resultTitle(step.result.exitCode),
                tail: step.result.tail,
                age: age(step.result.at, nowMs),
              },
      })),
    }
  })

// The restart band. Once the app has come back it only lists what each
// project said when it saved, until the orchestrator closes the request.
const restartOf = (board: Dashboard, nowMs: number): View['restart'] => {
  const isOver = board.restart?.restartedAt !== undefined
  // While the request is open, a project that works now counts too, also
  // one that started after the click or again after it saved. Working is
  // what the orchestrator reported or the app's session list shows, not
  // what GitHub shows. Once the app is back, nobody is asked any more.
  const facts = restartFactsOf(board, nowMs)
  const band = restartBand(board.restart ?? null, isOver ? { ...facts, repos: [], reports: {}, sessions: null } : facts)
  if (band === null) return null


  return isOver
    ? { ...band, title: 'Restarted: the sessions are being resumed', isSafe: false, isOver }
    : { ...band, isOver }
}

// Whether a board, as the text that is sent, is too large for the page.
// The helper counts bytes: a plain letter is one, any other character is
// counted as three, which is never too few.
const isTooLarge = (body: string): boolean =>
  body.length + 2 * (body.match(/[^\x00-\x7f]/g)?.length ?? 0) > BOARD_MAX_BYTES

// The board as the text the page gets. When it would be too large, long
// texts are left out, as few as make it fit (`level` says how many, see
// `Lean`). It is worked out anew for every board, so the texts come back
// once it fits again. While older history lines are open, the caller folds
// those away first, and nothing is left out here.
export const fitBoard = (
  board: Dashboard | null,
  nowMs: number,
  hasOpened: boolean,
): { view: View; body: string; level: Lean } => {
  let level: Lean = 0
  let view = boardView(board, nowMs, level)
  let body = JSON.stringify(view)
  while (!hasOpened && level < 2 && isTooLarge(body)) {
    level = (level + 1) as Lean
    view = boardView(board, nowMs, level)
    body = JSON.stringify(view)
  }

  return { view, body, level }
}

export const boardView = (board: Dashboard | null, nowMs: number, lean: Lean = 0): View => {
  if (board === null) {
    return {
      isLoading: true,
      error: null,
      needs: [],
      held: [],
      decisions: [],
      tiles: [],
      footer: { text: '', tone: 'dim' },
      alerts: { text: '', tone: 'dim' },
      cards: [],
      sections: [],
      steps: [],
      queued: [],
      restart: null,
      proposals: [],
      ideas: [],
      holdAll: { isOn: false, text: null, age: null },
    }
  }
  const allHeldAt = board.holds?.all ?? null
  const isGithubStale = isStale(board.githubAt, nowMs, GITHUB_EVERY_MS)

  return {
    isLoading: false,
    error: board.error,
    needs: needsOf(board, nowMs),
    held: heldOf(board, nowMs),
    decisions: board.decisions
      .filter(one => one.answer === null)
      .sort((a, b) => a.askedAt - b.askedAt)
      .map(one => ({
        id: one.id,
        project: one.project,
        kind: KIND_LABELS[one.kind],
        question: one.question,
        detail: one.detail,
        options: one.options.map((label, index) => ({
          label,
          hint: one.hints?.[index] ?? null,
        })),
        age: `asked ${age(one.askedAt, nowMs)}`,
      })),
    tiles: tilesOf(board, nowMs),
    footer: {
      text: `GitHub checked ${age(board.githubAt, nowMs)}${isGithubStale ? ' · stale' : ''}`,
      tone: isGithubStale ? 'warn' : 'dim',
    },
    alerts: { ...alertsLine(board.alert ?? null, nowMs), ...testWaitOf(board.testAlertAt ?? null, nowMs) },
    cards: board.rows.map((row, index) => cardOf(row, nowMs, index, board, lean)),
    steps: handWorkOf(board, nowMs, lean),
    queued: queuedOf(board),
    restart: restartOf(board, nowMs),
    proposals: [...(board.proposals ?? [])]
      .sort((a, b) => a.askedAt - b.askedAt)
      .map(one => ({
        id: one.id,
        name: one.name,
        text: one.text,
        age: `asked ${age(one.askedAt, nowMs)}`,
      })),
    ideas: ideasOf(board, '*', nowMs),
    holdAll:
      allHeldAt === null
        ? { isOn: false, text: null, age: null }
        : { isOn: true, text: 'All sessions are held', age: `set ${age(allHeldAt, nowMs)}` },
    sections: [
      ...section('Since yesterday', board.since),
      ...section(
        'Notes',
        board.notes.map(note => `${note.text} · ${age(note.at, nowMs)}`),
      ),
      ...section('Plan check', board.drift, 'warn'),
      ...section('Warnings', board.warnings, 'warn'),
      ...straySection(board, nowMs),
    ],
  }
}
