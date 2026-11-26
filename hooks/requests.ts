// What the user can hand in on the page besides answers and clicks: a
// feature request for a project, a message to a project, and a proposal for
// a new project. Pure rules: what is accepted, and that a repeat of the same
// thing counts once. Each one only hands a text to the orchestrator; nothing
// here creates or changes anything outside the dashboard.

import type { FeatureRequest, Proposal, RequestState, SentMessage } from '../types'

export type { FeatureRequest, Proposal, RequestState, SentMessage } from '../types'

const MIN_TEXT = 10
const MAX_TEXT = 2000
const MAX_NOTE = 300
const MAX_OPEN_REQUESTS = 50
const MAX_PROPOSALS = 5
// Requests that are built or dropped stay in the window for a while: the
// newest of each project.
const MAX_CLOSED_KEPT = 20
// How much of a text one line of the orchestrator's list shows.
const LISTED_TEXT = 200
// A page that sends the same thing again this soon is a retry or a double
// click, not a second wish.
const REPEAT_MS = 60_000
// A new project's name becomes a repository and a folder name later, so it
// is as plain as a name can be.
const PROJECT_NAME = /^[a-z0-9][a-z0-9-]{1,39}$/
const STATES: readonly string[] = ['saved', 'planning', 'plan', 'approved', 'built', 'dropped']

export const requestWords: Record<RequestState, string> = {
  saved: 'saved',
  planning: 'being planned',
  plan: 'plan with you',
  approved: 'approved',
  built: 'built',
  dropped: 'dropped',
}

// A project of the plan is named like a GitHub repository.
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/
// Characters that print nothing or turn the reading order around: a text
// with them could show one thing and say another.
const HIDDEN = /[\u0080-\u009f​-‏‪-‮⁦-⁩]/g
const MAX_OUTBOX = 20

// Paragraphs stay, as one empty line between them; everything else that is
// white space becomes one space.
const tidy = (text: string): string =>
  text
    .replace(HIDDEN, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map(part => part.replace(/\s+/g, ' ').trim())
    .filter(part => part !== '')
    .join('\n\n')

const isOpen = (one: FeatureRequest): boolean => one.state !== 'built' && one.state !== 'dropped'

const unknown = (repo: unknown, repos: string[]): string =>
  `Unknown project "${String(repo)}". Known projects: ${repos.join(', ')}.`

export const addRequest = (
  held: FeatureRequest[],
  input: { repo: unknown; text: unknown },
  repos: string[],
  now: number,
  id: string,
): { held: FeatureRequest[]; request: FeatureRequest } | { duplicate: true } | { error: string } => {
  const project = input.repo
  if (typeof project !== 'string' || !repos.includes(project)) return { error: unknown(project, repos) }

  const text = typeof input.text === 'string' ? tidy(input.text) : ''
  if (text.length < MIN_TEXT || text.length > MAX_TEXT) {
    return { error: `A feature request is ${MIN_TEXT} to ${MAX_TEXT} characters long.` }
  }
  const isRepeat = held.some(
    one => one.project === project && one.text === text && now - one.askedAt <= REPEAT_MS,
  )
  if (isRepeat) return { duplicate: true }
  if (held.filter(one => one.project === project && isOpen(one)).length >= MAX_OPEN_REQUESTS) {
    return { error: `${project} already has ${MAX_OPEN_REQUESTS} open requests.` }
  }
  const request: FeatureRequest = {
    id,
    project,
    text,
    state: 'saved',
    askedAt: now,
    changedAt: now,
    note: null,
  }

  return { held: [...held, request], request }
}

// The orchestrator's word on a request: where it stands, and a line on it.
export const setRequest = (
  held: FeatureRequest[],
  input: { id?: unknown; state?: unknown; note?: unknown },
  now: number,
): { held: FeatureRequest[]; answer: string } | { error: string } => {
  const found = held.find(one => one.id === input.id)
  if (found === undefined) return { error: `No request "${String(input.id)}".` }
  if (input.state === undefined && input.note === undefined) {
    return { error: 'Give the request a state, a note, or both.' }
  }
  if (input.state !== undefined && (typeof input.state !== 'string' || !STATES.includes(input.state))) {
    return { error: `A request is ${STATES.join(', ')}.` }
  }
  if (input.note !== undefined && typeof input.note !== 'string') {
    return { error: 'A note is a line of text.' }
  }
  const next: FeatureRequest = {
    ...found,
    state: (input.state as RequestState | undefined) ?? found.state,
    note:
      input.note === undefined
        ? found.note
        : input.note.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE) || null,
    changedAt: now,
  }

  return {
    held: held.map(one => (one.id === next.id ? next : one)),
    answer: `Recorded: request ${next.id} of ${next.project}: ${requestWords[next.state]}.`,
  }
}

// Drops the oldest closed requests of each project beyond the newest
// `MAX_CLOSED_KEPT`. Open ones are never dropped, and the order stays.
export const trimRequests = (held: FeatureRequest[]): FeatureRequest[] => {
  const kept = new Set<FeatureRequest>()
  for (const project of new Set(held.map(one => one.project))) {
    held
      .filter(one => one.project === project && !isOpen(one))
      .sort((a, b) => b.changedAt - a.changedAt)
      .slice(0, MAX_CLOSED_KEPT)
      .forEach(one => kept.add(one))
  }

  return held.filter(one => isOpen(one) || kept.has(one))
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// The counter a store hands back, never behind an id the store shows: an
// entry that is dropped here has still used its id.
const counterOf = (stored: unknown, counter: unknown, id: RegExp): number => {
  const used = (Array.isArray(stored) ? stored : [])
    .map(one => (isRecord(one) && typeof one.id === 'string' ? id.exec(one.id) : null))
    .map(match => (match === null ? 0 : Number(match[1])))
  const said = typeof counter === 'number' && Number.isInteger(counter) && counter > 0 ? counter : 0

  return Math.max(said, ...used)
}

const REQUEST_ID = /^r(\d{1,9})$/
const PROPOSAL_ID = /^p(\d{1,9})$/

// What the store holds was written by an earlier run of the dashboard, but
// anything can be in a store. Only entries that could have been saved by the
// rules above come back; the rest is dropped, so nothing can stop the board.
export const restoreRequests = (
  stored: unknown,
  counter: unknown,
): { held: FeatureRequest[]; counter: number } => {
  const held: FeatureRequest[] = []
  for (const one of Array.isArray(stored) ? stored : []) {
    const isGood =
      isRecord(one) &&
      typeof one.id === 'string' &&
      REQUEST_ID.test(one.id) &&
      !held.some(kept => kept.id === one.id) &&
      typeof one.project === 'string' &&
      REPO_NAME.test(one.project) &&
      typeof one.text === 'string' &&
      one.text !== '' &&
      one.text.length <= MAX_TEXT &&
      typeof one.state === 'string' &&
      STATES.includes(one.state) &&
      Number.isFinite(one.askedAt) &&
      Number.isFinite(one.changedAt) &&
      (one.note === null || typeof one.note === 'string')
    if (!isGood) continue

    held.push({
      id: one.id as string,
      project: one.project as string,
      text: one.text as string,
      state: one.state as RequestState,
      askedAt: one.askedAt as number,
      changedAt: one.changedAt as number,
      note: one.note === null ? null : (one.note as string).slice(0, MAX_NOTE),
    })
  }

  return { held, counter: counterOf(stored, counter, REQUEST_ID) }
}

export const restoreProposals = (
  stored: unknown,
  counter: unknown,
): { held: Proposal[]; counter: number } => {
  const held: Proposal[] = []
  for (const one of Array.isArray(stored) ? stored : []) {
    const isGood =
      held.length < MAX_PROPOSALS &&
      isRecord(one) &&
      typeof one.id === 'string' &&
      PROPOSAL_ID.test(one.id) &&
      !held.some(kept => kept.id === one.id) &&
      typeof one.name === 'string' &&
      PROJECT_NAME.test(one.name) &&
      !held.some(kept => kept.name === one.name) &&
      typeof one.text === 'string' &&
      one.text !== '' &&
      one.text.length <= MAX_TEXT &&
      Number.isFinite(one.askedAt)
    if (!isGood) continue

    held.push({
      id: one.id as string,
      name: one.name as string,
      text: one.text as string,
      askedAt: one.askedAt as number,
    })
  }

  return { held, counter: counterOf(stored, counter, PROPOSAL_ID) }
}

// One line of the list: quoted and cut, so a text can neither pose as
// another line nor fill the orchestrator's context.
const listed = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ')

  return flat.length > LISTED_TEXT
    ? `${JSON.stringify(flat.slice(0, LISTED_TEXT))}…`
    : JSON.stringify(flat)
}

// Messages to a project that the session has not taken yet. They wait in the
// store, so a restart in between does not lose what the page called sent.
export const restoreOutbox = (stored: unknown): SentMessage[] => {
  const held: SentMessage[] = []
  for (const one of Array.isArray(stored) ? stored : []) {
    const isGood =
      held.length < MAX_OUTBOX &&
      isRecord(one) &&
      typeof one.project === 'string' &&
      REPO_NAME.test(one.project) &&
      typeof one.text === 'string' &&
      one.text !== '' &&
      one.text.length <= MAX_TEXT &&
      Number.isFinite(one.at)
    if (isGood) held.push({ project: one.project as string, text: one.text as string, at: one.at as number })
  }

  return held
}

// What the orchestrator reads to see what is open: after a restart, or when
// a message about a request never reached it.
export const openText = (
  requests: FeatureRequest[],
  proposals: Proposal[],
  outbox: SentMessage[] = [],
): string => {
  const open = requests.filter(isOpen)
  if (open.length + proposals.length + outbox.length === 0) {
    return 'No open request and no new project asked for.'
  }

  return [
    ...(open.length === 0 ? [] : ['Open requests:']),
    ...open.map(one => `${one.id} ${one.project} (${requestWords[one.state]}): ${listed(one.text)}`),
    ...(proposals.length === 0 ? [] : ['New projects asked for:']),
    ...proposals.map(one => `${one.id} ${one.name}: ${listed(one.text)}`),
    ...(outbox.length === 0 ? [] : ['Messages not handed over yet:']),
    ...outbox.map(one => `${one.project}: ${listed(one.text)}`),
  ].join('\n')
}

// A message from the user to a project. `held` only holds the last minute,
// to tell a repeat from a new message; the history file keeps them all.
export const addMessage = (
  held: SentMessage[],
  input: { repo: unknown; text: unknown },
  repos: string[],
  now: number,
): { held: SentMessage[]; message: SentMessage } | { duplicate: true } | { error: string } => {
  const project = input.repo
  if (typeof project !== 'string' || !repos.includes(project)) return { error: unknown(project, repos) }

  const text = typeof input.text === 'string' ? tidy(input.text) : ''
  if (text === '' || text.length > MAX_TEXT) {
    return { error: `A message is 1 to ${MAX_TEXT} characters long.` }
  }
  const recent = held.filter(one => now - one.at <= REPEAT_MS)
  if (recent.some(one => one.project === project && one.text === text)) return { duplicate: true }

  const message = { project, text, at: now }

  return { held: [...recent, message], message }
}

// A project the user would like to have. Nothing is created from this: the
// orchestrator asks what is missing and puts one card with everything it
// would create before it creates anything.
export const addProposal = (
  held: Proposal[],
  input: { name: unknown; text: unknown },
  repos: string[],
  now: number,
  id: string,
): { held: Proposal[]; proposal: Proposal } | { duplicate: true } | { error: string } => {
  const name = input.name
  if (typeof name !== 'string' || !PROJECT_NAME.test(name)) {
    return { error: 'A project name is 2 to 40 small letters, digits and dashes, and starts with a letter or digit.' }
  }
  // Capitals make no other repository and no other folder.
  if (repos.some(repo => repo.toLowerCase() === name)) return { error: `${name} is already a project.` }
  if (held.some(one => one.name === name)) return { duplicate: true }

  const text = typeof input.text === 'string' ? tidy(input.text) : ''
  if (text.length < MIN_TEXT || text.length > MAX_TEXT) {
    return { error: `What the project should do is ${MIN_TEXT} to ${MAX_TEXT} characters long.` }
  }
  if (held.length >= MAX_PROPOSALS) {
    return { error: `${MAX_PROPOSALS} new projects are already waiting. Close one first.` }
  }
  const proposal = { id, name, text, askedAt: now }

  return { held: [...held, proposal], proposal }
}

// The proposals that are still only a wish: one whose project is in the
// plan by now has become that project, and must not count against the limit.
export const unmade = (held: Proposal[], repos: string[]): Proposal[] => {
  const made = new Set(repos.map(repo => repo.toLowerCase()))

  return held.filter(one => !made.has(one.name))
}

export const closeProposal = (
  held: Proposal[],
  id: unknown,
): { held: Proposal[] } | { error: string } =>
  held.some(one => one.id === id)
    ? { held: held.filter(one => one.id !== id) }
    : { error: `No open proposal "${String(id)}".` }
