// The steps a user does by hand, shown on the dashboard one at a time: what
// a checklist may hold, which step is in front of the user, and when a
// command on a step may run. Pure rules; register.tsx stores the lists and
// runs the command.
//
// A command reaches a step only through the orchestrator's `steps` tool, is
// kept exactly as given, and runs only after a click that names the step and
// the command's fingerprint as the page showed it.

import type { Checklist, HandStep, HandStepState, ListEnd } from '../types'
import { MAX_STEP_ANSWER, isObject } from './util'

const MAX_TITLE = 120
const MAX_STEPS = 20
// A step's text is a few short paragraphs; a warning, the expected output
// and the time it takes have places of their own.
const MAX_TEXT = 1500
const MAX_TEXT_LINES = 30
const MAX_WARN = 200
const MAX_EXPECT = 400
const MAX_EXPECT_LINES = 8
const MAX_TAKES = 40
const MAX_COMMAND = 500
const MAX_NOTE = 300
const MAX_WHERE = 60
const MAX_OPEN_PER_PROJECT = 3
// Lists in order: at most 8 in one chain, 20 waiting in all, and the ends of
// the last 50 lists kept, so a list that waits knows how the one before it ended.
const MAX_CHAIN = 8
const MAX_WAITING = 20
const MAX_ENDS = 50
const MIN_CHAIN_TITLE = 3
const MAX_CHAIN_TITLE = 80
const TAIL_LINES = 20
// Of a list that ended, a run keeps fewer lines: it is only read back.
const KEPT_TAIL_LINES = 5
const TAIL_CHARS = 300
// Printable ASCII only: no line break, no control character, nothing that
// could look like one character and be another.
const COMMAND_CHARS = /^[\x20-\x7E]+$/
const SETTABLE: readonly string[] = ['waiting', 'done', 'skipped', 'failed']
const WORDS: Record<string, string> = { done: 'done', skip: 'skipped', failed: 'did not work' }
const MAX_USER_NOTE = 500
const MAX_FIXING = 200
const MIN_ASKS = 3
const MAX_ASKS = 80
const MAX_ASKS_LINES = 20
// Labels that name output of several lines, and labels that name one thing.
const MANY_LINES = /\blines\b|\boutput\b|what it printed/i
const ONE_THING = /^(the|its|a|an|yes|no)\b/i
const MAX_ONE_THING = 40
// Said on the page when Done comes without the answer the step asks for. A
// page from before answers has no box, so it says what to do about that too.
export const NEEDS_ANSWER =
  'That step asks for your answer. Type it in the box on the step; if there is no box, reload the page.'
// Characters that print nothing or turn the reading order around.
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
const flat = (text: string, max: number): string => oneLine(text).slice(0, max)

// A text of several lines as it is kept: Windows line breaks become \n,
// hidden characters and the blanks at each line's end go, and a run of empty
// lines becomes one, which is what parts two paragraphs.
const tidyLines = (text: string): string =>
  text
    .replace(HIDDEN, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
const lineCount = (text: string): number => text.split('\n').length
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`
const isLinesWithin = (value: unknown, max: number, maxLines: number): value is string =>
  typeof value === 'string' && !/\r/.test(value) && value.length <= max && lineCount(value) <= maxLines
const isLineWithin = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value !== '' && value.length <= max && !/[\r\n]/.test(value)

// The warning, the expected output and the time a step takes, each in its
// place on the card. A step without them carries none of them.
const extrasOf = (
  value: Record<string, unknown>,
): { warn?: string; expect?: string; takes?: string } | string => {
  for (const field of ['warn', 'expect', 'takes'] as const) {
    if (value[field] !== undefined && typeof value[field] !== 'string') {
      return `"${field}" is ${field === 'expect' ? 'text' : 'a line of text'}.`
    }
  }
  const warn = typeof value.warn === 'string' ? oneLine(value.warn.replace(HIDDEN, '')) : ''
  if (value.warn !== undefined && (warn === '' || warn.length > MAX_WARN)) {
    return `"warn" is a warning or a deadline, at most ${MAX_WARN} characters on one line; this one has ${warn.length}.`
  }
  const expected = typeof value.expect === 'string' ? tidyLines(value.expect) : ''
  if (
    value.expect !== undefined &&
    (expected === '' || expected.length > MAX_EXPECT || lineCount(expected) > MAX_EXPECT_LINES)
  ) {
    return `"expect" is what the user should see, at most ${MAX_EXPECT} characters and ${MAX_EXPECT_LINES} lines; this one has ${plural(expected.length, 'character')} and ${plural(expected === '' ? 0 : lineCount(expected), 'line')}.`
  }
  if (value.expect !== undefined && value.check === true) {
    return '"expect" belongs to a step that does something; a check step asks its question in its text.'
  }
  const takes = typeof value.takes === 'string' ? oneLine(value.takes.replace(HIDDEN, '')) : ''
  if (value.takes !== undefined && (takes === '' || takes.length > MAX_TAKES)) {
    return `"takes" is how long the step takes, at most ${MAX_TAKES} characters on one line, such as "about 25 minutes"; this one has ${takes.length}.`
  }

  return {
    ...(warn === '' ? {} : { warn }),
    ...(expected === '' ? {} : { expect: expected }),
    ...(takes === '' ? {} : { takes }),
  }
}

// How many lines the answer box starts with when the step does not say:
// 4 for printed lines or output, 1 for one short thing ("the exit line",
// "yes or no"), otherwise the 2 the box always had.
export const guessAnswerLines = (asks: string): number => {
  if (MANY_LINES.test(asks)) return 4
  if (ONE_THING.test(asks) && asks.length <= MAX_ONE_THING) return 1

  return 2
}

const isAsksLines = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_ASKS_LINES

// What the user typed, with its line breaks: Windows ones become plain \n,
// hidden characters and the blank space around it go.
const tidyAnswer = (text: string): string =>
  text.replace(HIDDEN, '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_STEP_ANSWER).trimEnd()

const isFinished = (step: HandStep): boolean => step.state === 'done' || step.state === 'skipped'

const withoutFixing = (step: HandStep): HandStep => {
  if (step.fixing === undefined) return step

  const { fixing: _gone, ...rest } = step

  return rest
}

// The step in front of the user: the first one neither done nor skipped.
// -1 when the checklist is finished.
export const activeIndex = (list: Checklist): number =>
  list.closedAt === null ? list.steps.findIndex(step => !isFinished(step)) : -1

// Exactly one step is in front of the user. Whatever was changed, the first
// unfinished step becomes current (or stays failed), every later one waits,
// and a list with none left is closed.
const settle = (list: Checklist, now: number): Checklist => {
  const active = list.steps.findIndex(step => !isFinished(step))
  const steps = list.steps.map((step, index): HandStep => {
    // A finished step has nothing left to fix.
    if (isFinished(step)) return withoutFixing(step)
    if (index === active) return step.state === 'failed' ? step : { ...step, state: 'current' }

    return { ...step, state: 'waiting' }
  })

  return { ...list, steps, closedAt: active === -1 ? (list.closedAt ?? now) : null }
}

// A short mark of one command on one step (FNV-1a). It is no secret: the
// page sends it back with a Run click, and a card that has changed since it
// was drawn no longer matches.
export const fingerprintOf = (checklist: string, step: number, command: string): string => {
  let hash = 0x811c9dc5
  for (const char of `${checklist}\n${step}\n${command}`) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193) >>> 0
  }

  return hash.toString(16).padStart(8, '0')
}

const stepOf = (value: unknown): HandStep | string => {
  if (!isObject(value) || !filled(value.text)) return 'Every step needs a text.'

  // What the user is to type before Done counts: a few words on one line,
  // with or without a command.
  const asks = typeof value.asks === 'string' ? flat(value.asks, MAX_ASKS + 1) : ''
  if (value.asks !== undefined && (asks.length < MIN_ASKS || asks.length > MAX_ASKS)) {
    return `"asks" says what the user types, ${MIN_ASKS} to ${MAX_ASKS} characters on one line, such as "the last line it printed".`
  }
  // How many lines the answer is expected to have, for the box's height.
  if (value.asksLines !== undefined) {
    if (!isAsksLines(value.asksLines)) {
      return `"asksLines" is how many lines the answer is expected to have, a whole number from 1 to ${MAX_ASKS_LINES}.`
    }
    if (asks === '') return '"asksLines" belongs to a step with "asks".'
  }
  // Over its limit a text is refused, never cut: a cut step can say the
  // opposite of what was meant.
  const text = tidyLines(value.text)
  if (text === '') return 'Every step needs a text.'
  if (text.length > MAX_TEXT || lineCount(text) > MAX_TEXT_LINES) {
    return `A step's text is at most ${MAX_TEXT} characters and ${MAX_TEXT_LINES} lines; this one has ${plural(text.length, 'character')} and ${plural(lineCount(text), 'line')}. Put a warning into "warn" and the expected output into "expect".`
  }
  const extras = extrasOf(value)
  if (typeof extras === 'string') return extras
  const base = {
    text,
    state: 'waiting' as const,
    ...(asks === '' ? {} : { asks }),
    ...(isAsksLines(value.asksLines) ? { asksLines: value.asksLines } : {}),
    ...extras,
  }
  // A word where true or false belongs would be read as "no" without a
  // sign, and with it the second confirm would be gone.
  for (const flag of ['cannotUndo', 'check'] as const) {
    if (value[flag] !== undefined && typeof value[flag] !== 'boolean') {
      return `"${flag}" is true or false.`
    }
  }
  if (value.command === undefined) {
    if (value.cannotUndo !== undefined) return '"cannotUndo" belongs to a step with a command.'
    if (value.where !== undefined) return '"where" belongs to a step with a command.'

    return { ...base, kind: value.check === true ? 'check' : 'do' }
  }
  // Where a command runs when that is not this PC: a few plain words, such
  // as "on the server". Such a command is shown for copying and never run.
  const where = typeof value.where === 'string' ? flat(value.where, MAX_WHERE + 1) : ''
  if (value.where !== undefined && (where === '' || where.length > MAX_WHERE)) {
    return `"where" is a few words, at most ${MAX_WHERE} characters, such as "on the server".`
  }
  if (
    typeof value.command !== 'string' ||
    value.command.trim() === '' ||
    value.command.length > MAX_COMMAND ||
    !COMMAND_CHARS.test(value.command)
  ) {
    return `A command is one line of plain characters, at most ${MAX_COMMAND} long.`
  }

  return {
    ...base,
    kind: 'command',
    command: value.command,
    ...(value.cannotUndo === true ? { cannotUndo: true } : {}),
    ...(where === '' ? {} : { where }),
  }
}

// A list from the tool's input, checked as a whole, before any limit.
const buildChecklist = (
  input: Record<string, unknown>,
  repos: string[],
  now: number,
  id: string,
): Checklist | string => {
  const project = input.project
  if (typeof project !== 'string' || !repos.includes(project)) {
    return `Unknown project "${String(project)}". Known projects: ${repos.join(', ')}.`
  }
  if (!filled(input.title)) return 'A checklist needs a title.'
  if (!Array.isArray(input.steps) || input.steps.length < 1 || input.steps.length > MAX_STEPS) {
    return `A checklist has 1 to ${MAX_STEPS} steps.`
  }
  if (input.gate !== undefined && typeof input.gate !== 'boolean') return '"gate" is true or false.'
  const steps: HandStep[] = []
  for (const value of input.steps) {
    const step = stepOf(value)
    if (typeof step === 'string') return step
    steps.push(step)
  }

  return settle(
    {
      id,
      project,
      title: flat(input.title, MAX_TITLE),
      steps,
      postedAt: now,
      closedAt: null,
      ...(input.gate === true ? { gate: true as const } : {}),
    },
    now,
  )
}

// A list that waits for another one cannot be worked until it opens.
export const isWorkable = (list: Checklist): boolean => list.after === undefined

// Whether the list waits for the user now: it can be worked, its step in
// front is not being fixed, and no run of that step is asked for or going
// (`running` holds those runs as "checklist:step").
export const isUsersTurn = (list: Checklist, running: readonly string[]): boolean => {
  if (!isWorkable(list)) return false

  const active = activeIndex(list)
  const step = list.steps[active]

  return step === undefined || (step.fixing === undefined && !running.includes(`${list.id}:${active + 1}`))
}

// Only lists that can be worked count against a project's three.
const isProjectFull = (held: Checklist[], project: string): boolean =>
  held.filter(one => one.project === project && one.closedAt === null && isWorkable(one)).length >=
  MAX_OPEN_PER_PROJECT
const FULL = (project: string): string =>
  `${project} already has ${MAX_OPEN_PER_PROJECT} open checklists. Close one first.`
const waitingCount = (held: Checklist[]): number => held.filter(one => !isWorkable(one)).length
const TOO_MANY_WAITING = `At most ${MAX_WAITING} lists may wait at once. Close some first.`

export const openChecklist = (
  input: Record<string, unknown>,
  held: Checklist[],
  repos: string[],
  now: number,
  id: string,
): { held: Checklist[]; checklist: Checklist } | { error: string } => {
  const checklist = buildChecklist(input, repos, now, id)
  if (typeof checklist === 'string') return { error: checklist }
  if (isProjectFull(held, checklist.project)) return { error: FULL(checklist.project) }

  return { held: [...held, checklist], checklist }
}

// Several lists under one title, each waiting for the one before it, also
// across projects. All of them are posted, or none. `idOf` gives the id of
// the list at each place, from 0.
export const postChain = (
  input: Record<string, unknown>,
  held: Checklist[],
  repos: string[],
  now: number,
  idOf: (index: number) => string,
  chainId: string,
): { held: Checklist[]; lists: Checklist[] } | { error: string } => {
  const title = typeof input.chain === 'string' ? input.chain.trim() : ''
  if (title.length < MIN_CHAIN_TITLE || title.length > MAX_CHAIN_TITLE || /[\r\n]/.test(title)) {
    return { error: `A chain has a title of ${MIN_CHAIN_TITLE} to ${MAX_CHAIN_TITLE} characters on one line.` }
  }
  if (!Array.isArray(input.lists) || input.lists.length < 2 || input.lists.length > MAX_CHAIN) {
    return { error: `A chain has 2 to ${MAX_CHAIN} lists, in order.` }
  }
  const lists: Checklist[] = []
  for (const [index, value] of input.lists.entries()) {
    const where = `List ${index + 1}: `
    if (!isObject(value)) return { error: `${where}a list is an object with project, title and steps.` }
    if (value.after !== undefined) {
      return { error: `${where}a list in a chain waits for the one before it; it takes no "after".` }
    }
    const built = buildChecklist(value, repos, now, idOf(index))
    if (typeof built === 'string') return { error: `${where}${built}` }
    const before = lists[index - 1]
    lists.push({
      ...built,
      ...(before === undefined ? {} : { after: before.id }),
      chain: { id: chainId, title, place: index + 1 },
    })
  }
  const first = lists[0]
  if (first !== undefined && isProjectFull(held, first.project)) return { error: FULL(first.project) }
  if (waitingCount(held) + lists.length - 1 > MAX_WAITING) return { error: TOO_MANY_WAITING }

  return { held: [...held, ...lists], lists }
}

// One list behind an open one, of any project. When that one is in a
// chain, the new list goes to the chain's end; otherwise the two start a
// chain named after the first (`isNewChain`).
export const postAfter = (
  input: Record<string, unknown>,
  held: Checklist[],
  repos: string[],
  now: number,
  id: string,
  chainId: string,
  ends: ListEnd[] = [],
): { held: Checklist[]; checklist: Checklist; isNewChain: boolean } | { error: string } => {
  const target = held.find(one => one.id === input.after)
  if (target === undefined) {
    return {
      error: `"after" names an open checklist, such as c1; there is no open checklist "${String(input.after)}".`,
    }
  }
  const built = buildChecklist(input, repos, now, id)
  if (typeof built === 'string') return { error: built }

  const chain = target.chain ?? { id: chainId, title: target.title, place: 1 }
  // It waits for the chain's last open list, and takes the place after every
  // list the chain ever had, also those that have left.
  const members = held.filter(one => one.chain?.id === chain.id)
  const last = members.reduce((best, one) => ((one.chain?.place ?? 0) > (best.chain?.place ?? 0) ? one : best), target)
  const place =
    Math.max(1, ...[...members, ...ends].filter(one => one.chain?.id === chain.id).map(one => one.chain?.place ?? 1)) + 1
  if (place > MAX_CHAIN) return { error: `A chain holds at most ${MAX_CHAIN} lists.` }
  if (waitingCount(held) + 1 > MAX_WAITING) return { error: TOO_MANY_WAITING }

  const checklist: Checklist = { ...built, after: last.id, chain: { ...chain, place } }
  const marked = target.chain === undefined ? held.map(one => (one.id === target.id ? { ...one, chain } : one)) : held

  return { held: [...marked, checklist], checklist, isNewChain: target.chain === undefined }
}

// Why a list waits: the list before it is open (or stands on a step that
// did not work), was finished behind a gate, was closed unfinished, or is
// not known any more. Null for a list that can be worked.
export type ListWait = {
  after: string
  why: 'open' | 'failed' | 'gate' | 'closed' | 'unknown'
  before: { id: string; project: string; title: string; place: number | null } | null
}

export const waitOf = (list: Checklist, held: Checklist[], ends: ListEnd[]): ListWait | null => {
  const after = list.after
  if (after === undefined) return null

  const open = held.find(one => one.id === after)
  const end = ends.find(one => one.id === after)
  const known = open ?? end
  // Its place counts only within the same chain: "list 2" means nothing elsewhere.
  const place = known?.chain !== undefined && known.chain.id === list.chain?.id ? known.chain.place : null
  const before =
    known === undefined ? null : { id: known.id, project: known.project, title: known.title, place }
  if (open !== undefined) {
    const step = open.steps[activeIndex(open)]

    return { after, why: step?.state === 'failed' ? 'failed' : 'open', before }
  }
  if (end === undefined) return { after, why: 'unknown', before }
  if (end.how === 'closed') return { after, why: 'closed', before }

  // A finished list without a gate opens the next one at once (`advance`).
  return { after, why: end.gate === true ? 'gate' : 'open', before }
}

// What a waiting list says about it, for the page and the tool's answers.
// The list before it is "list 2" within its chain; `byProject` names it by
// project and title instead when it belongs to another project.
export const waitWords = (list: Checklist, wait: ListWait | null, byProject = false): string => {
  if (wait === null) return ''

  const { before } = wait
  const name =
    before === null
      ? wait.after
      : before.place !== null && !(byProject && before.project !== list.project)
        ? `list ${before.place}`
        : `${before.project}: ${before.title}`
  switch (wait.why) {
    case 'failed':
      return `Waits for ${name} (a step did not work)`
    case 'gate':
      return `Waits for the orchestrator to check ${name}`
    case 'closed':
      return `Waits: ${name} was closed before it was finished`
    case 'unknown':
      return `Waits for ${wait.after}, which the dashboard no longer knows`
    default:
      return `Waits for ${name}`
  }
}

// A step kept to be read back: what it said and what was answered, with
// the last lines of its run, which can be the answer itself.
const keptStep = (step: HandStep): HandStep => {
  const { result, keepAsks: _keep, ...rest } = step

  return result === undefined ? rest : { ...rest, result: { ...result, tail: result.tail.slice(-KEPT_TAIL_LINES) } }
}
const withoutSteps = (end: ListEnd): ListEnd => {
  const { steps: _steps, ...rest } = end

  return rest
}

// Notes how a list left. Only the newest ends are kept. A list of a chain
// that was open also keeps its steps, so the list after it can read back
// into it, and the one kept before gives them up. A list that never opened
// has nothing to read back.
export const endList = (ends: ListEnd[], list: Checklist, how: ListEnd['how'], now: number): ListEnd[] => {
  const isKept = list.chain !== undefined && list.after === undefined

  return [
    ...ends
      .filter(one => one.id !== list.id)
      .map(one => (isKept && one.chain?.id === list.chain?.id ? withoutSteps(one) : one)),
    {
      id: list.id,
      project: list.project,
      title: list.title,
      how,
      at: now,
      ...(list.gate === true ? { gate: true as const } : {}),
      ...(list.chain === undefined ? {} : { chain: list.chain }),
      ...(isKept ? { steps: list.steps.map(keptStep) } : {}),
    },
  ].slice(-MAX_ENDS)
}

// A chain with no open list left keeps no steps: there is no list in front
// to read back from.
const pruneKept = (ends: ListEnd[], held: Checklist[]): ListEnd[] =>
  ends.map(one =>
    one.steps !== undefined && !held.some(list => list.chain?.id === one.chain?.id) ? withoutSteps(one) : one,
  )

// After every change: finished lists leave and are noted as finished, and a
// list that waited for one of them opens, unless that one had a gate.
export const advance = (
  held: Checklist[],
  ends: ListEnd[],
  now: number,
): { held: Checklist[]; ends: ListEnd[]; opened: { list: Checklist; after: string }[]; finished: Checklist[] } => {
  const finished = held.filter(one => one.closedAt !== null)
  const noted = finished.reduce((all, one) => endList(all, one, 'finished', now), ends)
  const opened: { list: Checklist; after: string }[] = []
  const left = held
    .filter(one => one.closedAt === null)
    .map(one => {
      const after = one.after
      if (after === undefined || held.some(other => other.id === after && other.closedAt === null)) return one

      const end = noted.find(other => other.id === after)
      if (end?.how !== 'finished' || end.gate === true) return one

      const { after: _gone, ...rest } = one
      const list = { ...rest, openedAt: now }
      opened.push({ list, after })

      return list
    })

  return { held: left, ends: pruneKept(noted, left), opened, finished }
}

// The orchestrator opens a list that stands: after a gate, after a list
// that was closed unfinished, or after one the dashboard no longer knows.
export const goList = (
  id: unknown,
  held: Checklist[],
  ends: ListEnd[],
  now: number,
): { held: Checklist[]; checklist: Checklist } | { error: string } => {
  const list = held.find(one => one.id === id)
  if (list === undefined) return { error: `No open checklist "${String(id)}".` }
  const wait = waitOf(list, held, ends)
  if (wait === null) return { error: `Checklist ${list.id} does not wait.` }
  if (wait.why === 'open' || wait.why === 'failed') {
    return {
      error: `Checklist ${list.id} waits for ${wait.after}, which is still open: it opens by itself when ${wait.after} is finished.`,
    }
  }
  const { after: _gone, ...rest } = list
  const checklist = { ...rest, openedAt: now }

  return { held: swap(held, checklist), checklist }
}

// What the orchestrator is told about the list after one that just ended:
// that it is open now, that it waits for its check, or that it stands.
export const nextWords = (
  id: string,
  held: Checklist[],
  ends: ListEnd[],
  opened: { list: Checklist; after: string }[],
): string => {
  const open = opened.find(one => one.after === id)
  if (open !== undefined) return `Next: ${open.list.id} of ${open.list.project} is open now.`

  const waiting = held.find(one => one.after === id)
  if (waiting === undefined) return ''
  const why = waitOf(waiting, held, ends)?.why
  if (why === 'gate') {
    const back = waiting.chain === undefined ? `${id} back with the steps tool (id ${id}` : `chain ${waiting.chain.id} back with the steps tool (id ${waiting.chain.id}`

    return `Next: ${waiting.id} of ${waiting.project} waits for your check: read ${back}, read true), then call it with id ${waiting.id} and go true once you have judged the answers.`
  }

  return why === 'closed'
    ? `${waiting.id} of ${waiting.project} waited for it and stands now: open it with go true, or close it.`
    : ''
}

// What `saveAs` keeps of a list: every step field the tool takes, so the
// list posted again from it is the same.
export const savedFormOf = (list: Checklist): { title: string; steps: Record<string, unknown>[] } => ({
  title: list.title,
  steps: list.steps.map(step => ({
    text: step.text,
    ...(step.kind === 'check' ? { check: true } : {}),
    ...(step.command === undefined ? {} : { command: step.command }),
    ...(step.where === undefined ? {} : { where: step.where }),
    ...(step.cannotUndo === true ? { cannotUndo: true } : {}),
    ...(step.asks === undefined ? {} : { asks: step.asks }),
    ...(step.asksLines === undefined ? {} : { asksLines: step.asksLines }),
    ...(step.warn === undefined ? {} : { warn: step.warn }),
    ...(step.expect === undefined ? {} : { expect: step.expect }),
    ...(step.takes === undefined ? {} : { takes: step.takes }),
  })),
})

const KINDS: readonly string[] = ['do', 'check', 'command']
const STATES: readonly string[] = ['waiting', 'current', 'done', 'skipped', 'failed']

const isStoredStep = (value: unknown): value is HandStep =>
  isObject(value) &&
  typeof value.kind === 'string' &&
  KINDS.includes(value.kind) &&
  typeof value.state === 'string' &&
  STATES.includes(value.state) &&
  value.text !== '' &&
  isLinesWithin(value.text, MAX_TEXT, MAX_TEXT_LINES) &&
  (value.warn === undefined || isLineWithin(value.warn, MAX_WARN)) &&
  (value.expect === undefined || (value.expect !== '' && isLinesWithin(value.expect, MAX_EXPECT, MAX_EXPECT_LINES))) &&
  (value.takes === undefined || isLineWithin(value.takes, MAX_TAKES)) &&
  (value.kind === 'command'
    ? typeof value.command === 'string' &&
      value.command.length <= MAX_COMMAND &&
      COMMAND_CHARS.test(value.command)
    : value.command === undefined) &&
  (value.cannotUndo === undefined || value.cannotUndo === true) &&
  (value.where === undefined ||
    (value.kind === 'command' &&
      typeof value.where === 'string' &&
      value.where !== '' &&
      value.where.length <= MAX_WHERE &&
      !/[\r\n]/.test(value.where))) &&
  (value.note === undefined || typeof value.note === 'string') &&
  (value.fixing === undefined ||
    (isObject(value.fixing) && isLineWithin(value.fixing.text, MAX_FIXING) && typeof value.fixing.at === 'number')) &&
  (value.userNote === undefined ||
    (typeof value.userNote === 'string' &&
      value.userNote.length <= MAX_USER_NOTE &&
      !/[\r\n]/.test(value.userNote))) &&
  (value.asks === undefined ||
    (typeof value.asks === 'string' &&
      value.asks.length >= MIN_ASKS &&
      value.asks.length <= MAX_ASKS &&
      !/[\r\n]/.test(value.asks))) &&
  (value.asksLines === undefined || (value.asks !== undefined && isAsksLines(value.asksLines))) &&
  (value.answer === undefined ||
    (typeof value.answer === 'string' &&
      value.answer.length <= MAX_STEP_ANSWER &&
      !/\r/.test(value.answer))) &&
  (value.result === undefined ||
    (isObject(value.result) &&
      Array.isArray(value.result.tail) &&
      value.result.tail.every(line => typeof line === 'string') &&
      typeof value.result.at === 'number')) &&
  (value.keepAsks === undefined || value.keepAsks === true)

const isChainMark = (value: unknown): boolean =>
  isObject(value) &&
  typeof value.id === 'string' &&
  /^q\d+$/.test(value.id) &&
  typeof value.title === 'string' &&
  // As short as a list title: a chain started with `after` is named after one.
  value.title.trim() !== '' &&
  value.title.length <= MAX_TITLE &&
  !/[\r\n]/.test(value.title) &&
  typeof value.place === 'number' &&
  Number.isInteger(value.place) &&
  value.place >= 1 &&
  value.place <= MAX_CHAIN

// The order marks of a stored list; a list from before chains has none.
const isStoredOrder = (one: Record<string, unknown>): boolean =>
  (one.after === undefined || (typeof one.after === 'string' && /^c\d+$/.test(one.after))) &&
  (one.gate === undefined || one.gate === true) &&
  (one.chain === undefined || isChainMark(one.chain)) &&
  (one.openedAt === undefined || typeof one.openedAt === 'number')

// The stored ends; a damaged one is left out.
export const restoreEnds = (stored: unknown): ListEnd[] =>
  (Array.isArray(stored) ? stored : [])
    .filter(
      (one): one is ListEnd =>
        isObject(one) &&
        typeof one.id === 'string' &&
        typeof one.project === 'string' &&
        typeof one.title === 'string' &&
        (one.how === 'finished' || one.how === 'closed') &&
        typeof one.at === 'number' &&
        (one.gate === undefined || one.gate === true) &&
        (one.chain === undefined || isChainMark(one.chain)),
    )
    // Damaged kept steps are dropped alone: the end itself still says how
    // the list left.
    .map(one =>
      one.steps === undefined ||
      (one.chain !== undefined &&
        Array.isArray(one.steps) &&
        one.steps.length >= 1 &&
        one.steps.length <= MAX_STEPS &&
        one.steps.every(isStoredStep))
        ? one
        : withoutSteps(one),
    )
    .slice(-MAX_ENDS)

// What the store holds may come from an older version or be damaged. Only a
// list that would pass as a new one is taken back, so one bad entry can
// neither stop the board nor put a command on the page that the rules
// refuse. The counter never falls behind an id that was already used.
export const restoreChecklists = (
  stored: unknown,
  // null when the plan is not read yet: the board then leaves out the lists
  // of projects the plan does not have.
  repos: string[] | null,
  counter: unknown,
): { held: Checklist[]; counter: number } => {
  const lists = Array.isArray(stored) ? stored : []
  const numbers = lists.flatMap(one => {
    const match = isObject(one) && typeof one.id === 'string' ? /^c(\d+)$/.exec(one.id) : null

    return match ? [Number(match[1])] : []
  })
  const held = lists.filter(
    (one): one is Checklist =>
      isObject(one) &&
      typeof one.id === 'string' &&
      typeof one.project === 'string' &&
      (repos === null || repos.includes(one.project)) &&
      typeof one.title === 'string' &&
      !/[\r\n]/.test(one.title) &&
      typeof one.postedAt === 'number' &&
      one.closedAt === null &&
      Array.isArray(one.steps) &&
      one.steps.length >= 1 &&
      one.steps.length <= MAX_STEPS &&
      one.steps.every(isStoredStep) &&
      isStoredOrder(one),
  )

  return { held, counter: Math.max(typeof counter === 'number' ? counter : 0, ...numbers) }
}

const swap = (held: Checklist[], next: Checklist): Checklist[] =>
  held.map(one => (one.id === next.id ? next : one))

// The list a waiting list waits for: "list 2" within its chain, else its id.
const waitName = (list: Checklist, held: Checklist[]): string => {
  const before = held.find(one => one.id === list.after)
  const place = before?.chain !== undefined && before.chain.id === list.chain?.id ? before.chain.place : null

  return place === null ? String(list.after) : `list ${place}`
}
const waitingText = (list: Checklist, held: Checklist[]): string =>
  `That list waits for ${waitName(list, held)} and cannot be worked yet.`

// The orchestrator changes one step: its state, a note for the user, or both.
export const updateStep = (
  input: Record<string, unknown>,
  held: Checklist[],
  now: number,
): { held: Checklist[]; answer: string } | { error: string } => {
  const list = held.find(one => one.id === input.id)
  if (list === undefined) return { error: `No open checklist "${String(input.id)}".` }

  const index = typeof input.step === 'number' ? input.step - 1 : -1
  const step = list.steps[index]
  if (step === undefined) return { error: `"${list.title}" has steps 1 to ${list.steps.length}.` }
  if (input.state === undefined && input.note === undefined) {
    return { error: 'Give the step a state (waiting, done, skipped or failed), a note, or both.' }
  }
  if (input.state !== undefined && (typeof input.state !== 'string' || !SETTABLE.includes(input.state))) {
    return { error: 'A step can be set to waiting, done, skipped or failed.' }
  }
  if (input.note !== undefined && typeof input.note !== 'string') {
    return { error: 'A note is a line of text.' }
  }
  const note = typeof input.note === 'string' ? oneLine(input.note) : ''
  if (note.length > MAX_NOTE) {
    return { error: `A note is one line of at most ${MAX_NOTE} characters; this one has ${note.length}.` }
  }
  if (input.state !== undefined && list.after !== undefined) {
    return {
      error: `Checklist ${list.id} waits for ${waitName(list, held)}: only a note can be put on its steps until it opens.`,
    }
  }
  const changed: HandStep = {
    ...step,
    ...(input.state === undefined ? {} : { state: input.state as HandStepState }),
    ...(input.note === undefined ? {} : { note }),
  }
  const next = settle({ ...list, steps: list.steps.map((one, at) => (at === index ? changed : one)) }, now)
  const said = next.steps[index]?.state ?? changed.state

  return {
    held: swap(held, next),
    answer: `Recorded: step ${index + 1} of "${list.title}" is ${said}.`,
  }
}

// The orchestrator marks the step in front of the user as being fixed
// (`fixing`, why), or takes the mark off once the fix is in (`fixed`, what
// was fixed). While it is marked the step is not the user's to do and its
// Run is off; the fix becomes the step's note, and a step the user said did
// not work is in front again, to be tried anew.
export const markFixing = (
  input: Record<string, unknown>,
  held: Checklist[],
  now: number,
): { held: Checklist[]; list: Checklist; answer: string; isFixed: boolean } | { error: string } => {
  const list = held.find(one => one.id === input.id)
  if (list === undefined) return { error: `No open checklist "${String(input.id)}".` }
  if (list.after !== undefined) return { error: waitingText(list, held) }

  const index = typeof input.step === 'number' ? input.step - 1 : -1
  const step = list.steps[index]
  if (step === undefined) return { error: `"${list.title}" has steps 1 to ${list.steps.length}.` }
  if (input.fixing !== undefined && input.fixed !== undefined) return { error: 'Give fixing or fixed, not both.' }

  const isFixing = input.fixing !== undefined
  const said = isFixing ? input.fixing : input.fixed
  const text = typeof said === 'string' ? oneLine(said.replace(HIDDEN, '')) : ''
  if (text === '' || text.length > MAX_FIXING) {
    return {
      error: `${isFixing ? '"fixing" is why the step is being fixed' : '"fixed" is what was fixed'}, one line of at most ${MAX_FIXING} characters.`,
    }
  }
  const name = `step ${index + 1} of "${list.title}"`
  if (isFixing && index !== activeIndex(list)) {
    return { error: `Step ${index + 1} is not the step in front of the user: only that one can be marked as being fixed.` }
  }
  if (!isFixing && step.fixing === undefined) {
    return { error: `Step ${index + 1} of "${list.title}" is not marked as being fixed.` }
  }
  const changed: HandStep = isFixing
    ? { ...step, fixing: { text, at: now } }
    : { ...withoutFixing(step), note: `Fixed: ${text}`, ...(step.state === 'failed' ? { state: 'current' as const } : {}) }
  const next = settle({ ...list, steps: list.steps.map((one, at) => (at === index ? changed : one)) }, now)

  return {
    held: swap(held, next),
    list: next,
    isFixed: !isFixing,
    answer: isFixing
      ? `Recorded: ${name} is being fixed. It is off the user's list and its Run button is off until you report the fix with fixed.`
      : `Recorded: ${name} is fixed. The user is alerted that it waits for them again.`,
  }
}

export const closeChecklist = (
  id: unknown,
  held: Checklist[],
): { held: Checklist[] } | { error: string } =>
  held.some(one => one.id === id)
    ? { held: held.filter(one => one.id !== id) }
    : { error: `No open checklist "${String(id)}".` }

// A click on Done, Skip or "Did not work". Only the step in front of the
// user takes it, so a click from a page that has not caught up changes
// nothing. A step that did not work stays in front, marked, with what the
// user wrote about it. A step that asks for an answer is done only with
// one; `answer` is what was kept of it, '' for any other click.
export const pageStep = (
  held: Checklist[],
  click: { checklist: unknown; step: unknown; action: unknown; note?: unknown; answer?: unknown },
  now: number,
): { held: Checklist[]; checklist: Checklist; said: string; answer: string } | { error: string } => {
  const list = held.find(one => one.id === click.checklist)
  if (list === undefined) return { error: 'That checklist is no longer open.' }
  if (list.after !== undefined) return { error: waitingText(list, held) }

  const index = typeof click.step === 'number' ? click.step - 1 : -1
  const word = typeof click.action === 'string' ? WORDS[click.action] : undefined
  if (word === undefined) return { error: 'A step can be marked done, skipped or not working.' }

  const step = list.steps[index]
  if (step === undefined || index !== activeIndex(list)) {
    return { error: 'That step is not the current one any more.' }
  }
  const state: HandStepState =
    click.action === 'done' ? 'done' : click.action === 'skip' ? 'skipped' : 'failed'
  const userNote =
    click.action === 'failed' && typeof click.note === 'string'
      ? flat(click.note.replace(HIDDEN, ''), MAX_USER_NOTE)
      : ''
  // Kept with its line breaks: pasted output stays readable. The message
  // quotes it as JSON and the history flattens it, so no line of it can pose
  // as a line of their own.
  const answer =
    click.action === 'done' && step.asks !== undefined && typeof click.answer === 'string'
      ? tidyAnswer(click.answer)
      : ''
  // What the orchestrator read from the run it typed is the answer already,
  // unless it said it could not read the result.
  const isAnswered = step.result !== undefined && step.keepAsks !== true
  if (click.action === 'done' && step.asks !== undefined && !isAnswered && answer === '') {
    return { error: NEEDS_ANSWER }
  }

  const next = settle(
    {
      ...list,
      steps: list.steps.map((one, at) => {
        if (at !== index) return one

        // What was written at an earlier "did not work" is kept when the
        // step is then done or skipped, as a record, and replaced or taken
        // away by a new "did not work": it is not what the user says now.
        const { userNote: before, ...rest } = one
        const kept = click.action === 'failed' ? userNote : (before ?? '')

        return {
          ...rest,
          state,
          ...(kept === '' ? {} : { userNote: kept }),
          ...(answer === '' ? {} : { answer }),
        }
      }),
    },
    now,
  )

  return {
    held: swap(held, next),
    checklist: next,
    said: `Step ${index + 1} of ${list.steps.length} ${word}: ${step.text}`,
    answer,
  }
}

// May this click run a command? Only the current step's own command, as the
// page showed it, and never twice at once. `isLate` marks a click from a page
// that has not caught up (the list ended, waits, or moved on): like a late
// Done, nothing the user has to act on.
export const runCheck = (
  held: Checklist[],
  click: { checklist: unknown; step: unknown; fingerprint: unknown; confirmed?: unknown },
  running: ReadonlySet<string>,
): { command: string; title: string; key: string } | { error: string; isLate?: true } => {
  const list = held.find(one => one.id === click.checklist)
  if (list === undefined) return { error: 'That checklist is no longer open.', isLate: true }
  if (list.after !== undefined) return { error: waitingText(list, held), isLate: true }

  const index = typeof click.step === 'number' ? click.step - 1 : -1
  const step = list.steps[index]
  if (step === undefined || index !== activeIndex(list)) {
    return { error: 'That step is not the current one any more.', isLate: true }
  }
  if (step.kind !== 'command' || step.command === undefined) {
    return { error: 'That step has no command to run.' }
  }
  if (step.fixing !== undefined) {
    return { error: `That step is being fixed (${step.fixing.text}): Run is off until the fix is in.` }
  }
  if (step.where !== undefined) {
    return { error: `This command is not for this PC (${step.where}): copy it and run it there.` }
  }
  if (click.fingerprint !== fingerprintOf(list.id, index + 1, step.command)) {
    return { error: 'The step has changed since the page showed it. Look at it again.' }
  }
  const key = `${list.id}:${index + 1}`
  if (running.has(key)) return { error: 'That command is already running.' }
  if (step.cannotUndo === true && click.confirmed !== true) {
    return { error: 'This step cannot be undone: confirm it a second time on the page.' }
  }

  return { command: step.command, title: `${list.title}: step ${index + 1}`, key }
}

// What a run left behind goes onto its step. Exit code 0 finishes the step;
// another code fails it and nothing further starts; no code at all (the
// Terminal panel reports none) leaves the step for the user to judge, unless
// the session says it worked (`worked`). `keepAsks` says the result could not be read, so a step that asks still
// waits for the user's answer; each report sets it anew.
export const runResult = (
  held: Checklist[],
  id: string,
  stepNumber: number,
  ran: { exitCode: number | null; tail: string[]; keepAsks?: boolean; worked?: boolean },
  now: number,
): Checklist[] => {
  const list = held.find(one => one.id === id)
  const step = list?.steps[stepNumber - 1]
  if (list === undefined || step === undefined || isFinished(step)) return held

  const result = {
    exitCode: ran.exitCode,
    tail: ran.tail.slice(-TAIL_LINES).map(line => line.slice(0, TAIL_CHARS)),
    at: now,
  }
  // The session read the output and says the run did what the step says:
  // the step is done, unless it asks the user for an answer.
  const isGood = ran.worked === true && ran.keepAsks !== true && step.asks === undefined
  const state: HandStepState =
    ran.exitCode === 0 || (ran.exitCode === null && isGood) ? 'done' : ran.exitCode === null ? step.state : 'failed'
  const steps = list.steps.map((one, at) => {
    if (at !== stepNumber - 1) return one

    const { keepAsks: _before, ...rest } = one

    return { ...rest, state, result, ...(ran.keepAsks === true ? { keepAsks: true as const } : {}) }
  })

  return swap(held, settle({ ...list, steps }, now))
}
