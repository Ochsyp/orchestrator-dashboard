// The files the dashboard keeps per project, under orchestrator/projects/:
// a history that is never cut (one file per month, one JSON line per event),
// so everything a project did can be shown without the orchestrator holding
// it in its context. Pure rules here: names, lines and parsing. The reading
// and writing itself is done in register.tsx.

import type { HistoryKind, HistoryLine, Plan, PlanText } from '../types'

const KINDS: readonly string[] = [
  'step',
  'answer',
  'merge',
  'request',
  'message',
  'note',
  'hand',
  'release',
]
const HISTORY_NAME = /^history-\d{4}-\d{2}\.jsonl$/
const MAX_TEXT = 2000
const MAX_DETAIL = 1500
const MAX_PLAN_TEXT = 20_000
const MAX_PLAN_SECTION = 3000
const MAX_PLAN_SECTIONS = 60
const CUT_MARK = '\n\n(cut here: longer than the window shows)'

// A longer text keeps its lines and paragraphs, because the page draws it
// as Markdown: only stray space goes, and more than one empty line.
const tidyLong = (text: string, max: number): string =>
  text
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^﻿/, '')
    .replace(/\t/g, ' ')
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max)

// A project's folder, or null for a name that is not a repo of the plan. A
// name reaches this from a web page and from tool calls, so nothing but an
// exact repo name of the plan ever becomes part of a path.
// The plan's own check lets dots through, so a name of dots only (the folder
// above, or the folder itself) and one ending in a dot or a space (on
// Windows the same folder as the name without it) are refused here. So is
// the folder of the orchestrator's own token count, which is no project's,
// in any case of letters: Windows folders make no difference between them.
export const OWN_DIR = '_orchestrator'
export const projectDir = (root: string, plan: Plan, repo: string): string | null =>
  plan.projects.some(project => project.repo === repo) && !/^\.+$|[. ]$/.test(repo) && repo.toLowerCase() !== OWN_DIR
    ? `${root}/projects/${repo}`
    : null

// Whether a line is news to the user: what the project did, not what the
// user did themself (an answer, a merge, a request, a message).
export const isNews = (line: HistoryLine): boolean => line.kind === 'step' || line.kind === 'note'

export const historyName = (atMs: number): string => {
  const at = new Date(atMs)
  const month = String(at.getUTCMonth() + 1).padStart(2, '0')

  return `history-${at.getUTCFullYear()}-${month}.jsonl`
}

// The file's text with one more line. A text that does not end in a line
// break (a write that was cut off) gets one first, so the new line stands on
// its own and the broken one is skipped when read.
export const addLine = (fileText: string, line: HistoryLine): string => {
  const text = line.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
  const start = fileText === '' || fileText.endsWith('\n') ? fileText : `${fileText}\n`
  // What the session wrote about the step, shown when the user opens the
  // entry. JSON keeps its line breaks inside the one line.
  const detail = line.detail === undefined ? '' : tidyLong(line.detail, MAX_DETAIL)

  return `${start}${JSON.stringify({ at: line.at, kind: line.kind, text, ...(detail === '' ? {} : { detail }) })}\n`
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// Never throws: a file can be half-written or edited by hand, and one bad
// line must not hide the rest. A byte order mark an editor put in front is
// dropped, and a text longer than a stored line can be is cut.
export const parseHistory = (fileText: string): HistoryLine[] =>
  fileText.replace(/^﻿/, '').split(/\r?\n/).flatMap(raw => {
    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      return []
    }
    const isLine =
      isObject(value) &&
      typeof value.at === 'number' &&
      Number.isFinite(value.at) &&
      typeof value.kind === 'string' &&
      KINDS.includes(value.kind) &&
      typeof value.text === 'string'

    if (!isLine) return []

    const detail = typeof value.detail === 'string' ? tidyLong(value.detail, MAX_DETAIL) : ''

    return [
      {
        at: (value as HistoryLine).at,
        kind: (value as HistoryLine).kind as HistoryKind,
        text: (value as HistoryLine).text.slice(0, MAX_TEXT),
        ...(detail === '' ? {} : { detail }),
      },
    ]
  })

// A project's plan as its session describes it (`plan.md` in its folder):
// what stands before the first "## " heading, and one section per heading.
// A heading is a step's name as plan.json has it, so each step can show its
// own paragraph. Never throws; a file that is no such text gives nothing.
export const parsePlanText = (fileText: string): PlanText => {
  // One character more than is read, to know whether the file was cut.
  const tidy = tidyLong(fileText, MAX_PLAN_TEXT + 1)
  const isCut = tidy.length > MAX_PLAN_TEXT
  const lines = tidy.slice(0, MAX_PLAN_TEXT).split('\n')
  const sections: { name: string; lines: string[] }[] = []
  const intro: string[] = []
  let isInCode = false
  for (const line of lines) {
    // A "## " line inside a code block is part of the code, not a step.
    if (/^(```|~~~)/.test(line)) isInCode = !isInCode
    const heading = isInCode ? null : /^##\s+(.+)$/.exec(line)
    if (heading !== null && sections.length < MAX_PLAN_SECTIONS) {
      sections.push({ name: (heading[1] ?? '').replace(/\s+/g, ' ').trim(), lines: [] })
    } else if (sections.length > 0) {
      sections.at(-1)?.lines.push(line)
      // The file's own title says nothing the window does not.
    } else if (!/^#\s/.test(line)) {
      intro.push(line)
    }
  }
  // A text that is cut says so, at its limit or where the file's ended.
  const fit = (text: string, isLast: boolean): string => {
    const whole = text.trim()
    if (whole.length <= MAX_PLAN_SECTION && !(isLast && isCut)) return whole

    return `${whole.slice(0, MAX_PLAN_SECTION - CUT_MARK.length).trimEnd()}${CUT_MARK}`
  }
  const introText = fit(intro.join('\n'), sections.length === 0)

  return {
    intro: introText === '' ? null : introText,
    sections: sections
      .map((one, index) => ({ name: one.name, text: fit(one.lines.join('\n'), index === sections.length - 1) }))
      .filter(one => one.name !== ''),
  }
}

const sameName = (a: string, b: string): boolean =>
  a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase()

// What the plan text says about one step, by its name; null when it has no
// section, or an empty one.
export const planDetail = (plan: PlanText, step: string): string | null =>
  plan.sections.find(one => sameName(one.name, step))?.text || null

// The sections whose heading is no step of the plan: shown apart, so a
// renamed step or an idea for later is not lost.
export const planExtras = (plan: PlanText, steps: string[]): { name: string; text: string }[] =>
  plan.sections.filter(one => one.text !== '' && !steps.some(step => sameName(step, one.name)))

// The history files among a folder's entries, the newest month first.
export const historyNames = (entries: string[]): string[] =>
  entries.filter(name => HISTORY_NAME.test(name)).sort().reverse()

// The newest lines of several files' texts, newest first.
export const newestLines = (fileTexts: string[], count: number): HistoryLine[] =>
  fileTexts
    .flatMap(parseHistory)
    .sort((a, b) => b.at - a.at)
    .slice(0, count)
