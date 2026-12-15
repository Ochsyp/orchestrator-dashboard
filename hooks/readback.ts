// What the steps tool reads back to the orchestrator: a chain of lists or
// one list, with the steps and the user's answers the dashboard still keeps,
// so it can judge them at a gate. Everything the user or a run typed is
// quoted, so no line of it can pass for a line of the dashboard's own.

import type { Checklist, HandStep, ListEnd } from '../types'
import { activeIndex, waitOf, waitWords } from './steps'
import { age } from './view'

// In the overview a long answer or text is cut here, and a run shows its
// last few lines; reading one step gives all of it.
const SHORT_CHARS = 300
const SHORT_TAIL = 3
const STATE_WORDS: Record<HandStep['state'], string> = {
  waiting: 'waiting',
  current: 'current',
  done: 'done',
  skipped: 'skipped',
  failed: 'did not work',
}
const MORE = 'Read one step in full with id, step and read true.'

// JSON keeps a line break as \n. What it lets through that some readers
// break a line at, or that turns the reading order around, is escaped too:
// run lines are kept as the terminal printed them.
const escapeSeparators = (json: string): string =>
  json.replace(
    /[\u0085\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
const quote = (text: string): string => escapeSeparators(JSON.stringify(text))

const shortQuote = (text: string, where: string | null): string => {
  const chars = Array.from(text)
  if (where === null || chars.length <= SHORT_CHARS) return quote(text)

  return `${quote(`${chars.slice(0, SHORT_CHARS).join('')}…`)} (${chars.length} characters: read ${where} for all of it)`
}

const runWords = (result: NonNullable<HandStep['result']>, nowMs: number, isShort: boolean): string => {
  const how = result.exitCode === null ? 'typed into the Terminal panel' : `exit code ${result.exitCode}`
  const lines = isShort ? result.tail.slice(-SHORT_TAIL) : result.tail

  return `Run, ${how}, ${age(result.at, nowMs)}, last ${lines.length} line${lines.length === 1 ? '' : 's'}: ${escapeSeparators(JSON.stringify(lines))}`
}

// One step, its text first and under it what was answered and noted.
// `where` names the step for the note on a shortened text; null gives all.
const stepLines = (step: HandStep, number: number, nowMs: number, where: string | null): string[] => {
  const isShort = where !== null

  return [
    `Step ${number}, ${STATE_WORDS[step.state]}: ${shortQuote(step.text, where)}`,
    ...(step.command === undefined
      ? []
      : [`  Command${step.where === undefined ? '' : ` (${step.where})`}: ${quote(step.command)}`]),
    // A step set back keeps its old answer in the store; it waits for a new one.
    ...(step.answer === undefined || step.state !== 'done' ? [] : [`  The user's answer: ${shortQuote(step.answer, where)}`]),
    ...(step.userNote === undefined ? [] : [`  The user wrote under "Did not work": ${shortQuote(step.userNote, where)}`]),
    ...(step.note === undefined ? [] : [`  Your note: ${quote(step.note)}`]),
    ...(step.result === undefined ? [] : [`  ${runWords(step.result, nowMs, isShort)}`]),
  ]
}

// How a list stands, in words: open, waiting and for what, or how it ended.
const stateOf = (list: Checklist | ListEnd, held: Checklist[], ends: ListEnd[], nowMs: number): string => {
  if ('how' in list) {
    return list.how === 'finished'
      ? `finished ${age(list.at, nowMs)}${list.gate === true ? ', with a gate' : ''}`
      : `closed ${age(list.at, nowMs)}, before it was finished`
  }
  const words = waitWords(list, waitOf(list, held, ends))
  if (words !== '') return `${words.charAt(0).toLowerCase()}${words.slice(1)}`

  return `open, at step ${activeIndex(list) + 1} of ${list.steps.length}`
}

const isWaiting = (list: Checklist | ListEnd): boolean => !('how' in list) && list.after !== undefined

const chainRead = (chainId: string, held: Checklist[], ends: ListEnd[], nowMs: number): string | null => {
  const open = held.filter(one => one.chain?.id === chainId)
  const members = [...open, ...ends.filter(one => one.chain?.id === chainId && !open.some(other => other.id === one.id))]
  const first = members[0]?.chain
  if (first === undefined) return null

  const size = Math.max(...members.map(one => one.chain?.place ?? 0))
  const lines = [`Chain ${chainId} ${quote(first.title)}, ${size} list${size === 1 ? '' : 's'}. What the user typed is quoted.`]
  for (let place = 1; place <= size; place += 1) {
    const list = members.find(one => one.chain?.place === place)
    if (list === undefined) {
      lines.push(`List ${place}: no longer known to the dashboard.`)
      continue
    }
    lines.push(`List ${place}, ${list.id} of ${list.project}, ${quote(list.title)}: ${stateOf(list, held, ends, nowMs)}.`)
    // Steps of an open list and of the kept ended list; a list that waits
    // has nothing answered yet.
    if (isWaiting(list) || list.steps === undefined) continue
    list.steps.forEach((step, index) => {
      lines.push(...stepLines(step, index + 1, nowMs, `step ${index + 1} of ${list.id}`).map(line => `  ${line}`))
    })
  }

  return [...lines, MORE].join('\n')
}

const listName = (list: Checklist | ListEnd): string =>
  `${list.id} of ${list.project}, ${quote(list.title)}${list.chain === undefined ? '' : ` (list ${list.chain.place} of chain ${list.chain.id} ${quote(list.chain.title)})`}`

// Reads back a chain (id q1) or a list (id c3), or with `step` one step of
// a list in full. Changes nothing.
export const readBack = (
  input: Record<string, unknown>,
  held: Checklist[],
  ends: ListEnd[],
  nowMs: number,
): { text: string } | { error: string } => {
  const id = input.id
  if (typeof id !== 'string' || id === '') {
    return { error: 'read needs an id: a chain, such as q1, or a checklist, such as c3.' }
  }
  const unknown = { error: `No checklist or chain ${quote(id)} is known to the dashboard.` }
  if (/^q\d+$/.test(id)) {
    if (input.step !== undefined) {
      return { error: 'A step is read from a checklist: give its id, such as c3, with step.' }
    }
    const text = chainRead(id, held, ends, nowMs)

    return text === null ? unknown : { text }
  }
  const list: Checklist | ListEnd | undefined = held.find(one => one.id === id) ?? ends.find(one => one.id === id)
  if (list === undefined) return unknown

  const steps = list.steps
  if (input.step !== undefined) {
    if (steps === undefined) return { error: `The steps of ${list.id} are no longer kept.` }
    const index = typeof input.step === 'number' && Number.isInteger(input.step) ? input.step - 1 : -1
    const step = steps[index]
    if (step === undefined) return { error: `${quote(list.title)} has steps 1 to ${steps.length}.` }
    return {
      text: [
        `Step ${index + 1} of ${steps.length} of ${listName(list)}, ${STATE_WORDS[step.state]}:`,
        `  ${quote(step.text)}`,
        ...stepLines(step, index + 1, nowMs, null)
          .slice(1)
          .map(line => `  ${line}`),
      ].join('\n'),
    }
  }
  const head = `Checklist ${listName(list)}: ${stateOf(list, held, ends, nowMs)}.`
  if (steps === undefined) {
    return {
      text: `${head}\nIts steps are no longer kept: only the newest ended list of a chain keeps them, while the chain has an open list.`,
    }
  }

  return {
    text: [
      head,
      ...steps.flatMap((step, index) => stepLines(step, index + 1, nowMs, `step ${index + 1} of ${list.id}`).map(line => `  ${line}`)),
      MORE,
    ].join('\n'),
  }
}
