// Every data shape of the dashboard, in one place. The engine requires this
// file to stand alone (no imports), so the modules import their types from
// here instead of declaring them next to the code.

// plan.json, as the user keeps it.
export type Step = {
  name: string
  branch?: string | string[]
  contains?: string | string[]
  done?: boolean
  // Steps of other projects that must be merged before this one can start.
  waitsFor?: WaitsFor | WaitsFor[]
  // The plan's final check (an audit of the finished work and its fixes): at
  // most one per project, as its last step. It is not counted as work left,
  // so a plan with only it open is complete; with it done, verified.
  verify?: boolean
}
export type WaitsFor = { repo: string; step: string }
export type Project = { repo: string; memory?: string; note?: string; steps: Step[] }
export type Plan = { owner: string; clones: string; projects: Project[] }

// One repo as GitHub and the local clone describe it.
export type Checks = 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null
export type Pr = {
  number: number
  title: string
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  headRefName: string
  mergedAt: string | null
  createdAt: string
  isDraft: boolean
  checks: Checks
  // false when GitHub reports conflicts, null while it has not worked it out.
  mergeable: boolean | null
  // The commit the dashboard last saw at the tip of the pull request. A
  // merge is pinned to it, so what gets merged is what the user was shown.
  headOid: string
  // True for a pull request from someone else's fork.
  isCrossRepository: boolean
  author: string
  // Whether anything runs checks for the pull request: a workflow file on
  // the default branch it merges into, or checks on that branch's latest
  // commit. Absent when not known; a pull request without checks is then
  // not ready.
  hasChecks?: boolean
}
// What is kept of a merged pull request that the minute's query no longer lists.
export type MergedPull = {
  number: number
  title: string
  headRefName: string
  mergedAt: string
  createdAt: string
}
export type MergeMethod = 'MERGE' | 'SQUASH' | 'REBASE'
export type Release = { tagName: string; publishedAt: string | null; isLatest: boolean }
// A release that is drafted and not published yet, with the checks of the
// commit its tag points at (null when there is no tag or no check). `oid` is
// that commit, absent when GitHub named none. `hasStarted` is whether any job
// of its failed checks ran a step, absent while that is not known for `oid`.
// `hasTag` is false when the tag does not exist yet: publishing makes it, and
// `oid` is then the draft's target, present only when that is a full commit id.
export type Draft = { tagName: string; checks: Checks; oid?: string; hasStarted?: boolean; hasTag?: false }
// The same question as CheckStart for a drafted release, kept per repo and
// tag (`draftKey`) and valid only for the commit it was asked about.
export type DraftStart = { tag: string; headOid: string; hasStarted: boolean; at: number }
export type RepoData = {
  // The last read failed for this repo: what is here is what GitHub last
  // said, or nothing. Whatever acts on GitHub goes by this alone.
  error: boolean
  // How many reads in a row failed; absent when the last one did not.
  missed?: number
  // GitHub has told nothing about this repo since the dashboard started, so
  // what is here is empty and not known; absent once it has.
  neverRead?: true
  // The open ones and every merged one, each newest first. One closed without
  // a merge is not in it.
  prs: Pr[]
  branches: string[]
  worktrees: string[]
  releases: Release[]
  // Absent on data read before the dashboard knew drafts.
  drafts?: Draft[]
  visibility: string
  // Set while older merged pull requests are missing in `prs`: they are still
  // being read, or GitHub did not answer for them. Absent when all are there.
  older?: 'reading' | 'failed'
  // How the user last merged in this repo; the merge button uses the same.
  mergeMethod: MergeMethod
}

// What the rules make of a plan and a repo.
export type StepState = 'done' | 'active' | 'planned'
export type ClassifiedStep = {
  name: string
  state: StepState
  pr: number | null
  // The plan's final check (see Step); absent on every other step.
  verify?: true
  // What the step waits for, as "repo: step"; absent when it does not wait.
  waits?: string
  // That wait is on a project not read yet, so whether it is over is not
  // known; absent otherwise.
  isWaitUnsure?: true
  // What the project's plan text says about this step; absent without one.
  detail?: string
  // Short phrases on what the step took (time, waiting, review rounds,
  // tokens); absent for a step without a pull request.
  stats?: string[]
}
// What the dashboard read from a project's files: its summary, the newest
// lines of its history, and whether older lines exist that were not loaded.
// A project's plan as its session describes it in `plan.md`: what stands
// before the first heading, and one section per "## " heading, which is a
// step's name.
export type PlanText = { intro: string | null; sections: { name: string; text: string }[] }
export type ProjectFiles = {
  summary: string | null
  lines: HistoryLine[]
  hasOlder: boolean
  // Absent when the project has no plan text.
  plan?: PlanText
  // Absent until the project's tokens were counted.
  usage?: Buckets
}
// The tokens a project's sessions used, in five-minute buckets. One bucket:
// when it starts, then input, output, cache read, cache write.
export type Buckets = number[][]
// What is kept about one pull request for the numbers of its step: when it
// first read ready (null while it is not) and at which commit, and how often
// it was reviewed, with the commit of the last review (its first 7 characters).
export type PrFacts = { readyAt: number | null; rounds: number; headOid?: string; reviewedOid?: string }
// `blocked`: the project cannot go on until something else happens, such as
// a step of another project, a decision or a date.
export type StatusKind = 'you' | 'working' | 'idle' | 'error' | 'blocked'
export type Status = { state: StatusKind; text: string }
// What a card's badge says. Unlike a status, it is worked out from facts:
// what waits for the user, a hold, and whether a session works (see badge.ts).
export type BadgeKind =
  | 'you'
  | 'hold'
  | 'waiting'
  | 'working'
  | 'blocked'
  | 'checks'
  | 'error'
  | 'unread'
  | 'finished'
  | 'verified'
  | 'idle'

// The order the projects are worked in. The user sets a priority on a card;
// `auto` leaves the project to the rule (fewest steps it can work on now first,
// `workable`).
export type Priority = 'auto' | 'first' | 'hold'
export type QueueGroup = 'first' | 'auto' | 'waiting' | 'hold' | 'finished'
export type QueueEntry = {
  repo: string
  priority: Priority
  group: QueueGroup
  // Open steps, without the final check: what the user reads as left.
  left: number
  // Of those, the steps no wait holds back: the order and the groups go by
  // this number, never by `left`.
  workable: number
  // The first step another project must merge before this one can go on.
  waitsOn: string | null
  // That wait is on a project not read yet (see ClassifiedStep); absent
  // otherwise.
  isWaitUnsure?: true
  // The next open step waits for certain (`waitsOn`) while later steps do
  // not, so the project can do nothing now; absent otherwise, also when no
  // step is left that does not wait (`workable` is 0).
  isNextWaiting?: true
  // Every step is done, the final check (`verify`) too; absent otherwise.
  isVerified?: true
}

// This PC, from the background reader.
export type Pc = { freeGb: number; totalGb: number; cpu: number }
export type PcReading = { cpu: number; freeGb: number; at: number }
// How many sessions may work, judged by the PC's load.
export type Slots = {
  cap: number
  working: number
  free: number
  mayStart: boolean
  // Why no new session may start, or that the load is not known.
  reason: string | null
  isLoadKnown: boolean
  isMemoryLow: boolean
}

// The four things a pull request needs before the button reads "Merge", and
// a fifth, `Waits for`, only while the orchestrator says it waits for something.
export type PartState = 'ok' | 'missing' | 'failed'
export type ReadyPart = {
  name: 'Checks' | 'Review' | 'Changelog' | 'Privacy' | 'Waits for'
  state: PartState
  text: string
}
// What the orchestrator said one pull request waits for, as a noun phrase
// ("the stick check"). It holds for the pull request, whatever its commit.
export type PrWait = { pr: number; reason: string; at: number }
// `isNotStarted` is set when GitHub started none of the pull request's
// checks: they read as failed there, but no job ran a single step.
export type Ready = { parts: ReadyPart[]; isReady: boolean; isNotStarted?: true }
// Whether any job of a pull request's failed checks ran a step, asked once
// per commit and again after a while (`at` is when), because a re-run can
// change the answer without a new commit.
export type CheckStart = { pr: number; headOid: string; hasStarted: boolean; at: number }
// What the orchestrator reported about one pull request at one commit. A
// new push makes it count for nothing, because the commit no longer matches.
export type ReadyReport = {
  pr: number
  headOid: string
  review: 'clean' | 'blocking' | null
  privacy: 'clean' | 'findings' | null
  at: number
  // What the review found, a few plain lines; absent when none were given.
  findings?: string[]
}
// What one pull request changes: its own text, its files (the first ones,
// with `fileCount` as the true number) and its added and removed lines.
export type PrFile = { path: string; additions: number; deletions: number }
export type PrLook = {
  body: string
  files: PrFile[]
  fileCount: number
  additions: number
  deletions: number
}
// Whether a pull request changes CHANGELOG.md, looked up once per commit.
// The same answer holds the look into the pull request, when it could be read.
// `touchesWorkflows` says whether the pull request changes a file in
// .github/workflows; absent when the answer did not say.
export type Changelog = { pr: number; headOid: string; has: boolean; touchesWorkflows?: boolean; look?: PrLook }

// What the orchestrator hands in through the report tool. `isWaiting` goes
// with `working`: the session waits for a long run of its own (tests, a
// build), so a long silence is expected.
export type Override = { state: StatusKind; text: string; at: number; isWaiting?: true }
export type Note = { text: string; at: number }
// One finished step of a project, in a line.
export type Activity = { text: string; at: number }
// One line of a project's history file: a finished step, an answer the user
// gave, a merge, a feature request, a message to the project, or a note.
// `hand` is a step of hand work the user marked done or skipped on the page;
// `release` is a drafted release the user published from the page.
export type HistoryKind =
  | 'step'
  | 'answer'
  | 'merge'
  | 'request'
  | 'message'
  | 'note'
  | 'hand'
  | 'release'
// `detail` is what the session wrote about a finished step: a few
// paragraphs the user opens with a click on the entry.
export type HistoryLine = { at: number; kind: HistoryKind; text: string; detail?: string }

// Work the user does by hand, shown on the page one step at a time. A step
// is something to do, something to check, or a command the page can run.
export type HandStepKind = 'do' | 'check' | 'command'
export type HandStepState = 'waiting' | 'current' | 'done' | 'skipped' | 'failed'
export type HandStep = {
  kind: HandStepKind
  text: string
  // Shown and run exactly as given; only on a `command` step.
  command?: string
  cannotUndo?: boolean
  // Set when the command is for another machine, in a few words ("on the
  // server"): the page then offers it for copying and never runs it.
  where?: string
  state: HandStepState
  // The card's fixed places: a warning or deadline (one line), what the
  // user should see (a few lines), and how long the step takes (a few words).
  warn?: string
  expect?: string
  takes?: string
  // A line the project's session added while the user is at it.
  note?: string
  // What the user wrote when they marked the step as not working.
  userNote?: string
  // What the user is to type before the step counts as done, in a few words
  // ("the last line it printed"), and what they typed when they marked it.
  asks?: string
  // How many lines the answer is expected to have (1 to 20), for the height
  // of its box. Only with `asks`; without it the view guesses from the label.
  asksLines?: number
  // What they typed, with its line breaks (\n).
  answer?: string
  // What the last run left: the exit code (null when the command was typed
  // into the Terminal panel, which reports none) and its last lines.
  result?: { exitCode: number | null; tail: string[]; at: number }
  // Set when the orchestrator could not read that run's result (it shows in
  // another window): the step still waits for the user's typed answer.
  keepAsks?: true
  // Set while a session fixes what keeps the step from working, with why
  // and since when: the step is then not the user's to do, and Run is off.
  fixing?: { text: string; at: number }
}
export type Checklist = {
  id: string
  project: string
  title: string
  steps: HandStep[]
  postedAt: number
  // Set when the last step was finished or skipped.
  closedAt: number | null
  // The list this one waits for. While it is set, the list cannot be worked:
  // it opens when that list is finished, or by the orchestrator's `go`.
  after?: string
  // When this list is finished, the next one waits for the orchestrator's `go`.
  gate?: true
  // The chain of lists this one belongs to, and its place there (from 1).
  chain?: ChainMark
  // When a list that waited was opened.
  openedAt?: number
}
export type ChainMark = { id: string; title: string; place: number }
// How a list left the store, kept for a while so that a list waiting for it
// knows whether to open, and the chain can show what is behind it.
export type ListEnd = {
  id: string
  project: string
  title: string
  how: 'finished' | 'closed'
  at: number
  gate?: true
  chain?: ChainMark
  // Only the newest end of a chain that still has an open list: its steps
  // and the answers given, read back from the list in front. Read-only.
  steps?: HandStep[]
}
// A restart of the app the user asked for: which working projects were told
// to save, and what each one said.
export type RestartMark = { state: 'asked' | 'saved' | 'stopped'; text: string | null; at: number }
export type RestartRequest = {
  askedAt: number
  projects: Record<string, RestartMark>
  // Set once the orchestrator has taken the request. Before that its
  // message may still wait behind a turn, and nothing reads safe.
  toldAt?: number
  // The session that took the request, so that only it is told afterwards.
  sessionId?: string
  // Set once the app has come back and the orchestrator was told to resume.
  restartedAt?: number
}

// What the user holds back: every session since `all` (null when they may
// run), and each project on hold since when. `wasWorking` says that the hold
// stopped a working session, so taking it off is worth telling.
export type Holds = {
  all: number | null
  projects: Record<string, { at: number; wasWorking: boolean }>
}

// One of the app's sessions, as the orchestrator read it from the app and
// handed it in. `project` is null for a session that belongs to no project;
// `lastActivityAt` is null when the app gave no time.
export type AppSession = {
  project: string | null
  title: string
  state: 'running' | 'idle' | 'archived'
  lastActivityAt: number | null
}
// The app's sessions and when they were handed in: the page shows them with
// that age, because the mod cannot read the app's session list itself.
// `wasRestored` marks a list taken back from the store when the dashboard
// started: it is from before that start and may no longer be true.
export type SessionsReport = { at: number; sessions: AppSession[]; wasRestored?: true }

// How the last alert went. Alerts go to the phone only: `push` is null when
// the app confirmed the push, and says why not otherwise. `present` is a push
// the app skipped because the user was at it, which is no fault.
export type AlertState = {
  at: number
  title: string
  way: 'push' | 'present' | 'none'
  push: string | null
  // What the app's push tool answered, on one line of at most 100
  // characters, so nobody has to guess; absent when it answered nothing.
  answer?: string
  // Set on a test alert from the page, whose foot then shows `answer`.
  isTest?: true
}

// A question only the user can answer, shown on the page with buttons.
export type DecisionKind =
  | 'plan'
  | 'merge'
  | 'design'
  | 'release'
  | 'public'
  | 'privacy'
  | 'dependency'
  | 'other'
export type Decision = {
  id: string
  project: string
  kind: DecisionKind
  question: string
  detail: string | null
  // The suggested answers, as the short texts the user answers with.
  options: string[]
  // What each answer leads to, in the order of `options`; null where an
  // answer has no such line. Absent on decisions that were asked without any.
  hints?: (string | null)[]
  askedAt: number
  answer: string | null
  answeredAt: number | null
}

// The pull request a project's merge button would act on.
export type OpenPr = {
  number: number
  title: string
  author: string
  branch: string
  ci: string
  isGreen: boolean
  hasConflicts: boolean
  method: MergeMethod
  headOid: string
}

// One open pull request of a project with everything the page shows about
// it: its ready check, the look into it and the review's findings (both only
// for the commit it is at), and what a merge click from the page last failed
// with.
export type Pull = {
  pr: OpenPr
  ready: Ready
  look: PrLook | null
  findings: string[]
  mergeError: string | null
}

// The board the page draws.
export type Row = {
  // Every open pull request of the project, its own first and Dependabot's
  // last. `pr`, `ready`, `look` and `findings` below are those of the first.
  // Absent on a row built without them.
  pulls?: Pull[]
  activity: Activity[]
  pr: OpenPr | null
  mergeError: string | null
  repo: string
  visibility: string
  release: string | null
  // When the release in `release` was published (ISO time), for the
  // Released tile; null without a release or without a date.
  releaseAt: string | null
  note: string | null
  // The drafted release the Publish button acts on; absent when it has none.
  draft?: Draft
  // Why the last Publish click on this project did nothing; absent when
  // there is nothing to say.
  publishError?: string
  steps: ClassifiedStep[]
  merged: number
  total: number
  // From the repo's data (see RepoData). A project that was never read has
  // no steps and no counts here, because none of them are known.
  missed?: number
  neverRead?: true
  status: Status
  statusAt: number | null
  // Set when the orchestrator reported the project as working and waiting
  // for a long run of its own; absent otherwise.
  isWaiting?: true
  // The card's badge, worked out from facts. Absent on a row built without
  // it; the card then goes by the status.
  badge?: BadgeKind
  priority: Priority
  group: QueueGroup
  // From the order: all open steps, and those no wait holds back (see QueueEntry).
  left: number
  workable: number
  waitsOn: string | null
  // From the order: that wait is not certain (see QueueEntry).
  isWaitUnsure?: true
  // From the order: the next open step waits (see QueueEntry).
  isNextWaiting?: true
  // From the order: every step is done, the final check too; absent otherwise.
  isVerified?: true
  // The ready check of the shown pull request; null when there is none.
  ready: Ready | null
  // From the project's plan text: what stands before its first heading, and
  // the sections that match no step. Absent on a row built without them.
  planIntro?: string | null
  planExtras?: { name: string; text: string }[]
  // From the project's files: what it is, and what it did, newest first.
  summary: string | null
  history: HistoryLine[]
  // For each history line, in the same order: the time since the finished
  // step before it and the tokens in between, as phrases; empty for a line
  // that says neither. Absent on a row built without them.
  historyStats?: string[][]
  // All the project's tokens, and for how long they have been counted.
  totals?: { tokens: string; since: string } | null
  // Its tokens since Monday and in the week before, as one line; null when
  // neither week holds anything.
  week?: string | null
  // This week in numbers, for the first line of the window's history: steps
  // finished, the time between them and the time it waited for the user (in
  // words), and its sessions' output tokens. Absent when the week holds none.
  weekNumbers?: { steps: number; worked: string | null; waited: string | null; out: string | null }
  hasOlder: boolean
  // History lines newer than the user's last look at this project.
  unread: number
  seenAt: number | null
  // The look into the shown pull request and what its review found. Both
  // only for the commit the card shows; otherwise null and empty.
  look: PrLook | null
  findings: string[]
}
export type Dashboard = {
  rows: Row[]
  merged: number
  total: number
  waiting: string[]
  since: string[]
  notes: Note[]
  decisions: Decision[]
  drift: string[]
  failed: string[]
  warnings: string[]
  pc: Pc | null
  pcAt: number | null
  githubAt: number | null
  // The plan's usage limits; `resets` is when one resets in local words
  // ("Thu 15:00"), absent when the app gives no time.
  usage: { name: string; percent: number; resets?: string }[]
  slots: Slots
  error: string | null
  // The fields below are optional only so a test can build a board with just
  // what it checks; the board the mod builds carries them all, and the
  // sessions once the orchestrator handed them in.
  // The open hand-work lists, the steps whose command the orchestrator was
  // asked to run (as "checklist:step"), and an open restart request.
  checklists?: Checklist[]
  // How the last lists ended, for the chains that wait behind them.
  listEnds?: ListEnd[]
  running?: string[]
  restart?: RestartRequest | null
  // What the user holds back.
  holds?: Holds
  // The app's sessions as last handed in; absent until that happened.
  sessions?: SessionsReport
  // How the last alert went, for the page's foot: null when none has gone
  // out since the dashboard started.
  alert?: AlertState | null
  // When the dashboard last took a test alert click; null when it took none
  // since it started.
  testAlertAt?: number | null
  // The user's feature requests, and the projects they asked for that do not
  // exist yet.
  requests?: FeatureRequest[]
  proposals?: Proposal[]
  // The ideas that are still open: those of the plan's projects, and the
  // proposals for the setup (project "*").
  ideas?: Idea[]
  // The tokens of the week over all projects and the orchestrator's own
  // sessions, as the tile shows them.
  week?: { value: string; sub: string }
}

// What the user hands in on the page as text. A feature request moves through
// its states by the orchestrator's word; a proposal is a project the user
// would like to have, and nothing is created from it by the dashboard.
export type RequestState = 'saved' | 'planning' | 'plan' | 'approved' | 'built' | 'dropped'
export type FeatureRequest = {
  id: string
  project: string
  text: string
  state: RequestState
  askedAt: number
  changedAt: number
  // A line from the orchestrator, such as the phase it became.
  note: string | null
}
export type SentMessage = { project: string; text: string; at: number }
// An improvement a project's session offers after a merged phase (`idea`),
// or a skill or hook the orchestrator proposes for the setup (`proposal`,
// project "*"). An offer, not a question: it never counts as waiting on the
// user. The user takes it (`taken`) or says not now (`closed`).
export type IdeaKind = 'idea' | 'proposal'
export type IdeaState = 'open' | 'taken' | 'closed'
export type Idea = {
  id: string
  project: string
  kind: IdeaKind
  title: string
  text: string
  askedAt: number
  state: IdeaState
  answeredAt: number | null
}
export type Proposal = { id: string; name: string; text: string; askedAt: number }
