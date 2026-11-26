// Ideas: an improvement a project's session offers after a merged phase, or
// a skill or hook the orchestrator proposes for the setup itself. An idea is
// an offer, not a question: it has a place of its own on the page, never
// counts as waiting on the user and raises no alert. The user takes it or
// says not now. Pure rules here: what is accepted, and that each is answered
// once. Nothing here builds or installs anything; a taken idea becomes a
// feature request, which is planned and approved like any other.

import type { Idea, IdeaKind, IdeaState } from '../types'

export type { Idea } from '../types'

// The project name of a proposal for the setup itself.
const SETUP = '*'
const MAX_OPEN = 3
const MIN_TITLE = 3
const MAX_TITLE = 80
const MIN_TEXT = 10
const MAX_TEXT = 1000
// Answered ideas are kept so that the same title can be told from a new one
// and a taken proposal can be read again: the newest of each project.
const MAX_ANSWERED_KEPT = 20
// More than a store written by these rules can ever hold.
const MAX_HELD = 500
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/
const IDEA_ID = /^i(\d{1,9})$/
const KINDS: readonly string[] = ['idea', 'proposal']
const STATES: readonly string[] = ['open', 'taken', 'closed']
// Characters that print nothing or turn the reading order around: a text
// with them could show one thing and say another.
const HIDDEN = /[­؜⁠-⁤﻿\u0080-\u009f​-‏‪-‮⁦-⁩]/g
const WANTED = `Give 1 to ${MAX_OPEN} ideas, each with a title and a text.`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const oneLine = (text: string): string => text.replace(HIDDEN, '').replace(/\s+/g, ' ').trim()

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

const nameOf = (project: string): string => (project === SETUP ? 'the setup' : project)
const counted = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

// Offers up to three ideas for one project, or proposals for the setup when
// no project is given. All of them or none: one that is refused refuses the
// call, so the session knows what the user was shown.
export const addIdeas = (
  held: Idea[],
  input: { project?: unknown; ideas?: unknown },
  repos: string[],
  now: number,
  counter: number,
): { held: Idea[]; added: string[]; counter: number; answer: string } | { error: string } => {
  const project = input.project === undefined ? SETUP : input.project
  if (typeof project !== 'string' || (project !== SETUP && !repos.includes(project))) {
    return { error: `Unknown project "${String(project)}". Known projects: ${repos.join(', ')}.` }
  }
  const offered = input.ideas
  if (!Array.isArray(offered) || offered.length === 0 || offered.length > MAX_OPEN) return { error: WANTED }

  const kind: IdeaKind = project === SETUP ? 'proposal' : 'idea'
  const open = held.filter(one => one.project === project && one.state === 'open')
  const fresh: Idea[] = []
  for (const one of offered) {
    if (!isRecord(one) || typeof one.title !== 'string' || typeof one.text !== 'string') return { error: WANTED }

    const title = oneLine(one.title)
    const text = tidy(one.text)
    if (title.length < MIN_TITLE || title.length > MAX_TITLE) {
      return { error: `A title is ${MIN_TITLE} to ${MAX_TITLE} characters on one line.` }
    }
    if (text.length < MIN_TEXT || text.length > MAX_TEXT) {
      return { error: `An idea's text is ${MIN_TEXT} to ${MAX_TEXT} characters long.` }
    }
    const isSame = (other: Idea): boolean => other.title.toLowerCase() === title.toLowerCase()
    if (fresh.some(isSame)) return { error: `"${title}" is offered twice.` }

    const already = open.find(isSame)
    if (already !== undefined) return { error: `"${title}" is already offered to the user (${already.id}).` }

    fresh.push({
      id: `i${counter + fresh.length + 1}`,
      project,
      kind,
      title,
      text,
      askedAt: now,
      state: 'open',
      answeredAt: null,
    })
  }
  if (open.length + fresh.length > MAX_OPEN) {
    return {
      error: `${nameOf(project)} has ${counted(open.length, 'open idea')} already; at most ${MAX_OPEN} are open at a time. Close one, or wait for the user's answer.`,
    }
  }
  const added = fresh.map(one => one.id)

  return {
    held: [...held, ...fresh],
    added,
    counter: counter + fresh.length,
    answer: `Offered to the user: ${counted(fresh.length, kind)} for ${nameOf(project)} (${added.join(', ')}).`,
  }
}

const settle = (
  held: Idea[],
  id: unknown,
  state: IdeaState,
  now: number,
): { held: Idea[]; idea: Idea } | { error: string } => {
  const found = held.find(one => one.id === id && one.state === 'open')
  if (found === undefined) return { error: `No open idea "${String(id)}".` }

  const idea: Idea = { ...found, state, answeredAt: now }

  return { held: held.map(one => (one === found ? idea : one)), idea }
}

// The user's click: "take" or "notnow". Only an open idea takes one.
export const answerIdea = (
  held: Idea[],
  id: unknown,
  action: unknown,
  now: number,
): { held: Idea[]; idea: Idea } | { error: string } =>
  action === 'take'
    ? settle(held, id, 'taken', now)
    : action === 'notnow'
      ? settle(held, id, 'closed', now)
      : { error: 'An idea is taken or put off: take or notnow.' }

// A proposal the user took and the orchestrator has not closed yet: the
// user's yes, still to be carried out.
const isOwed = (one: Idea): boolean => one.project === SETUP && one.state === 'taken'

// The orchestrator takes an idea back, for one that no longer holds, or
// closes a proposal the user took, once it is carried out. A taken proposal
// keeps the time of the user's answer.
export const closeIdea = (
  held: Idea[],
  id: unknown,
  now: number,
): { held: Idea[]; answer: string } | { error: string } => {
  const owed = held.find(one => one.id === id && isOwed(one))
  const done =
    owed === undefined
      ? settle(held, id, 'closed', now)
      : { held: held.map(one => (one === owed ? { ...owed, state: 'closed' as const } : one)), idea: owed }

  return 'error' in done
    ? done
    : { held: done.held, answer: `Closed: idea ${done.idea.id} of ${nameOf(done.idea.project)}.` }
}

// What a taken idea asks for, as the text of the feature request it becomes.
export const requestTextOf = (idea: Idea): string => `${idea.title}\n\n${idea.text}`

// Drops the oldest answered ideas of each project beyond the newest
// `MAX_ANSWERED_KEPT`. Open ones and proposals still to be carried out are
// never dropped, and the order stays.
export const trimIdeas = (held: Idea[]): Idea[] => {
  const kept = new Set<Idea>()
  for (const project of new Set(held.map(one => one.project))) {
    held
      .filter(one => one.project === project && one.state !== 'open')
      .sort((a, b) => (b.answeredAt ?? 0) - (a.answeredAt ?? 0))
      .slice(0, MAX_ANSWERED_KEPT)
      .forEach(one => kept.add(one))
  }

  return held.filter(one => one.state === 'open' || isOwed(one) || kept.has(one))
}

// What the store holds was written by an earlier run of the dashboard, but
// anything can be in a store. Only entries that keep the rules a new idea
// keeps come back: the same lengths, a title and a text already tidied, and
// the kind its project gives it, whatever was stored. The counter never falls
// behind an id the store shows: an entry dropped here has still used its id.
export const restoreIdeas = (stored: unknown, counter: unknown): { held: Idea[]; counter: number } => {
  const held: Idea[] = []
  const used: number[] = []
  const seen = new Set<string>()
  for (const one of Array.isArray(stored) ? stored : []) {
    if (!isRecord(one)) continue

    const match = typeof one.id === 'string' ? IDEA_ID.exec(one.id) : null
    if (match === null) continue

    used.push(Number(match[1]))
    const isGood =
      !seen.has(one.id as string) &&
      typeof one.project === 'string' &&
      (one.project === SETUP || REPO_NAME.test(one.project)) &&
      typeof one.kind === 'string' &&
      KINDS.includes(one.kind) &&
      typeof one.title === 'string' &&
      one.title === oneLine(one.title) &&
      one.title.length >= MIN_TITLE &&
      one.title.length <= MAX_TITLE &&
      typeof one.text === 'string' &&
      one.text === tidy(one.text) &&
      one.text.length >= MIN_TEXT &&
      one.text.length <= MAX_TEXT &&
      typeof one.state === 'string' &&
      STATES.includes(one.state) &&
      Number.isFinite(one.askedAt) &&
      (one.answeredAt === null || Number.isFinite(one.answeredAt))
    if (!isGood) continue

    seen.add(one.id as string)
    held.push({
      id: one.id as string,
      project: one.project as string,
      kind: one.project === SETUP ? 'proposal' : 'idea',
      title: one.title as string,
      text: one.text as string,
      askedAt: one.askedAt as number,
      state: one.state as IdeaState,
      answeredAt: one.answeredAt as number | null,
    })
  }
  const said = typeof counter === 'number' && Number.isInteger(counter) && counter > 0 ? counter : 0

  // The newest entries, when the store holds more than these rules write.
  return { held: held.slice(-MAX_HELD), counter: used.reduce((most, one) => Math.max(most, one), said) }
}

// What the orchestrator reads to see what is still offered, and which
// proposals the user took that it has not closed yet: those come with their
// text, because the message about the click may never have arrived. One
// quoted line each, so a text can neither pose as another line.
export const ideasText = (held: Idea[]): string => {
  const line = (one: Idea): string => `${one.id} ${nameOf(one.project)}: ${JSON.stringify(oneLine(one.title))}`
  const open = held.filter(one => one.state === 'open')
  const owed = held.filter(isOwed)

  return [
    ...(open.length === 0 ? ['No idea is open.'] : ['Open ideas:', ...open.map(line)]),
    ...(owed.length === 0
      ? []
      : [
          'Proposals the user took. Carry each out as its text says, then close it:',
          ...owed.map(one => `${line(one)} What it says: ${JSON.stringify(oneLine(one.text))}`),
        ]),
  ].join('\n')
}
