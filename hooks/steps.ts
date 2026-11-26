// The steps a user does by hand, shown on the dashboard one at a time: what
// a checklist may hold, which step is in front of the user, and when a
// command on a step may run. Pure rules; register.tsx stores the lists and
// runs the command.
//
// A command reaches a step only through the orchestrator's `steps` tool, is
// kept exactly as given, and runs only after a click that names the step and
// the command's fingerprint as the page showed it.

import type { Checklist, HandStep, HandStepState } from '../types'

const MAX_TITLE = 120
const MAX_STEPS = 20
const MAX_TEXT = 500
const MAX_COMMAND = 500
const MAX_NOTE = 300
const MAX_WHERE = 60
const MAX_OPEN_PER_PROJECT = 3
const TAIL_LINES = 20
const TAIL_CHARS = 300
// Printable ASCII only: no line break, no control character, nothing that
// could look like one character and be another.
const COMMAND_CHARS = /^[\x20-\x7E]+$/
const SETTABLE: readonly string[] = ['waiting', 'done', 'skipped', 'failed']
const WORDS: Record<string, string> = { done: 'done', skip: 'skipped', failed: 'did not work' }
const MAX_USER_NOTE = 500
const MIN_ASKS = 3
const MAX_ASKS = 80
// About 40 lines of terminal output.
const MAX_STEP_ANSWER = 4000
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

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

const flat = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max)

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
    if (isFinished(step)) return step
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
  const base = {
    text: flat(value.text, MAX_TEXT),
    state: 'waiting' as const,
    ...(asks === '' ? {} : { asks }),
    ...(isAsksLines(value.asksLines) ? { asksLines: value.asksLines } : {}),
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
  // as "on the Pi". Such a command is shown for copying and never run.
  const where = typeof value.where === 'string' ? flat(value.where, MAX_WHERE + 1) : ''
  if (value.where !== undefined && (where === '' || where.length > MAX_WHERE)) {
    return `"where" is a few words, at most ${MAX_WHERE} characters, such as "on the Pi".`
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

export const openChecklist = (
  input: Record<string, unknown>,
  held: Checklist[],
  repos: string[],
  now: number,
  id: string,
): { held: Checklist[]; checklist: Checklist } | { error: string } => {
  const project = input.project
  if (typeof project !== 'string' || !repos.includes(project)) {
    return { error: `Unknown project "${String(project)}". Known projects: ${repos.join(', ')}.` }
  }
  if (!filled(input.title)) return { error: 'A checklist needs a title.' }
  if (!Array.isArray(input.steps) || input.steps.length < 1 || input.steps.length > MAX_STEPS) {
    return { error: `A checklist has 1 to ${MAX_STEPS} steps.` }
  }
  if (held.filter(one => one.project === project && one.closedAt === null).length >= MAX_OPEN_PER_PROJECT) {
    return { error: `${project} already has ${MAX_OPEN_PER_PROJECT} open checklists. Close one first.` }
  }
  const steps: HandStep[] = []
  for (const value of input.steps) {
    const step = stepOf(value)
    if (typeof step === 'string') return { error: step }
    steps.push(step)
  }
  const checklist = settle(
    { id, project, title: flat(input.title, MAX_TITLE), steps, postedAt: now, closedAt: null },
    now,
  )

  return { held: [...held, checklist], checklist }
}

const KINDS: readonly string[] = ['do', 'check', 'command']
const STATES: readonly string[] = ['waiting', 'current', 'done', 'skipped', 'failed']

const isStoredStep = (value: unknown): value is HandStep =>
  isObject(value) &&
  typeof value.kind === 'string' &&
  KINDS.includes(value.kind) &&
  typeof value.state === 'string' &&
  STATES.includes(value.state) &&
  typeof value.text === 'string' &&
  !/[\r\n]/.test(value.text) &&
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
      one.steps.every(isStoredStep),
  )

  return { held, counter: Math.max(typeof counter === 'number' ? counter : 0, ...numbers) }
}

const swap = (held: Checklist[], next: Checklist): Checklist[] =>
  held.map(one => (one.id === next.id ? next : one))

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
  const changed: HandStep = {
    ...step,
    ...(input.state === undefined ? {} : { state: input.state as HandStepState }),
    ...(input.note === undefined ? {} : { note: flat(input.note, MAX_NOTE) }),
  }
  const next = settle({ ...list, steps: list.steps.map((one, at) => (at === index ? changed : one)) }, now)
  const said = next.steps[index]?.state ?? changed.state

  return {
    held: swap(held, next),
    answer: `Recorded: step ${index + 1} of "${list.title}" is ${said}.`,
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
// page showed it, and never twice at once.
export const runCheck = (
  held: Checklist[],
  click: { checklist: unknown; step: unknown; fingerprint: unknown; confirmed?: unknown },
  running: ReadonlySet<string>,
): { command: string; title: string; key: string } | { error: string } => {
  const list = held.find(one => one.id === click.checklist)
  if (list === undefined) return { error: 'That checklist is no longer open.' }

  const index = typeof click.step === 'number' ? click.step - 1 : -1
  const step = list.steps[index]
  if (step === undefined || index !== activeIndex(list)) {
    return { error: 'That step is not the current one any more.' }
  }
  if (step.kind !== 'command' || step.command === undefined) {
    return { error: 'That step has no command to run.' }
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
// Terminal panel reports none) leaves the step for the user to judge.
// `keepAsks` says the result could not be read, so a step that asks still
// waits for the user's answer; each report sets it anew.
export const runResult = (
  held: Checklist[],
  id: string,
  stepNumber: number,
  ran: { exitCode: number | null; tail: string[]; keepAsks?: boolean },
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
  const state: HandStepState =
    ran.exitCode === 0 ? 'done' : ran.exitCode === null ? step.state : 'failed'
  const steps = list.steps.map((one, at) => {
    if (at !== stepNumber - 1) return one

    const { keepAsks: _before, ...rest } = one

    return { ...rest, state, result, ...(ran.keepAsks === true ? { keepAsks: true as const } : {}) }
  })

  return swap(held, settle({ ...list, steps }, now))
}
