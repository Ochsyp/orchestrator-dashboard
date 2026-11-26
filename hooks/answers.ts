// The log of the user's answers: one line per answered decision, which the
// page searches. The store keeps only the newest answered decisions, and a
// decision about the setup itself has no project history to stand in, so
// this log is the one place that keeps them all. One file per month, like a
// project's history: a file is read and written whole for every line, and
// the engine takes no file over 4 MiB. Pure rules: text and decisions in,
// file names and text out.

import type { Decision } from '../types'
import { MAX_ANSWER } from './util'
import { KIND_LABELS } from './view'

const MAX_QUESTION = 1000
// How a decision about the dashboard or the setup itself is stored ("*").
const NO_PROJECT = '*'

const tidy = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max)

// The file an answer given at this time belongs in, by the UTC month. The
// helper finds the files by this shape (server/helper.mjs, ANSWERS_FILE).
export const answersName = (atMs: number): string => {
  const at = new Date(atMs)
  const month = String(at.getUTCMonth() + 1).padStart(2, '0')

  return `answers-${at.getUTCFullYear()}-${month}.jsonl`
}

const lineOf = (decision: Decision): string =>
  JSON.stringify({
    id: decision.id,
    project: decision.project === NO_PROJECT ? 'Dashboard' : decision.project,
    kind: KIND_LABELS[decision.kind],
    question: tidy(decision.question, MAX_QUESTION),
    answer: tidy(decision.answer ?? '', MAX_ANSWER),
    askedAt: decision.askedAt,
    answeredAt: decision.answeredAt,
  })

// The file's text with one more line. A text that does not end in a line
// break (a write that was cut off) gets one first, so the new line stands on
// its own. A decision without an answer adds nothing.
export const addAnswer = (fileText: string, decision: Decision): string => {
  if (decision.answer === null) return fileText

  const start = fileText === '' || fileText.endsWith('\n') ? fileText : `${fileText}\n`

  return `${start}${lineOf(decision)}\n`
}

// What the months without a file yet start with: the answered decisions the
// store still holds, as file name -> text, oldest answer first.
export const firstAnswers = (decisions: Decision[]): Record<string, string> => {
  const files: Record<string, string> = {}
  const answered = decisions
    .filter(one => one.answer !== null && typeof one.answeredAt === 'number')
    .sort((a, b) => (a.answeredAt ?? 0) - (b.answeredAt ?? 0))
  for (const one of answered) {
    const name = answersName(one.answeredAt ?? 0)
    files[name] = addAnswer(files[name] ?? '', one)
  }

  return files
}
