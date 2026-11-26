import { expect, test } from 'claude-code/testing'

import {
  addLine,
  historyName,
  historyNames,
  newestLines,
  parseHistory,
  parsePlanText,
  planDetail,
  planExtras,
  OWN_DIR,
  projectDir,
} from './files'
import type { Plan } from '../types'

const PLAN: Plan = {
  owner: 'o',
  clones: 'C:/clones',
  projects: [
    { repo: 'alpha', steps: [] },
    { repo: 'beta-tool', steps: [] },
  ],
}
const ROOT = 'C:/Users/alex/.claude/orchestrator'
const NOV = Date.UTC(2026, 10, 13, 9, 30)
const DEC = Date.UTC(2026, 11, 1, 0, 0)

test("a project's folder is built only for a repo of the plan", () => {
  expect(projectDir(ROOT, PLAN, 'alpha')).toBe(`${ROOT}/projects/alpha`)
  expect(projectDir(ROOT, PLAN, 'beta-tool')).toBe(`${ROOT}/projects/beta-tool`)
  for (const bad of ['gamma', '', '..', '../alpha', 'alpha/..', 'alpha\\..\\x', 'C:', 'ALPHA', ' alpha']) {
    expect(projectDir(ROOT, PLAN, bad)).toBeNull()
  }
})

test('a plan repo whose name is only dots, or ends in a dot or a space, gets no folder', () => {
  // Such a name is a folder above, the folder itself, or on Windows the
  // same folder as the name without its ending.
  // The last two are the folder the orchestrator's own tokens are counted
  // into: on Windows the same folder in any case of letters.
  const odd = ['..', '.', '...', 'alpha.', 'alpha ', OWN_DIR, '_Orchestrator']
  const plan: Plan = { ...PLAN, projects: [...PLAN.projects, ...odd.map(repo => ({ repo, steps: [] }))] }

  for (const bad of odd) expect(projectDir(ROOT, plan, bad)).toBeNull()
  expect(projectDir(ROOT, plan, 'alpha')).toBe(`${ROOT}/projects/alpha`)
})

test('a line is stored with at most 2,000 characters of text, and read back with no more', () => {
  const long = 'x'.repeat(5000)
  const stored = addLine('', { at: NOV, kind: 'step', text: long })
  const byHand = `${JSON.stringify({ at: NOV, kind: 'note', text: long })}\n`

  expect(parseHistory(stored)[0]?.text.length).toBe(2000)
  // A line someone wrote into the file by hand is cut when it is read.
  expect(parseHistory(byHand)[0]?.text.length).toBe(2000)
})

test('a time that is not a real number is no line, and a file saved with a byte order mark keeps its first line', () => {
  expect(parseHistory('{"at":1e999,"kind":"step","text":"never ends"}')).toEqual([])
  expect(parseHistory(`﻿{"at":${NOV},"kind":"step","text":"first"}\n`)).toEqual([
    { at: NOV, kind: 'step', text: 'first' },
  ])
})

test('a line can carry a longer account of the step, with its lines and paragraphs, and reads back with it', () => {
  const detail = '  Wrote the size guard.  \r\n\r\n\r\n- `src/guard.py`,\tnew  \n- 12 tests  '
  const stored = addLine('', { at: NOV, kind: 'step', text: 'Size guard', detail })

  // Still one line in the file: the line breaks are inside the JSON text.
  expect(stored.split('\n').length).toBe(2)
  expect(parseHistory(stored)).toEqual([
    { at: NOV, kind: 'step', text: 'Size guard', detail: 'Wrote the size guard.\n\n- `src/guard.py`, new\n- 12 tests' },
  ])
  // Without one, or with an empty one, the line has no such field.
  expect(parseHistory(addLine('', { at: NOV, kind: 'step', text: 'x' }))).toEqual([{ at: NOV, kind: 'step', text: 'x' }])
  expect(parseHistory(addLine('', { at: NOV, kind: 'step', text: 'x', detail: ' \n ' }))).toEqual([{ at: NOV, kind: 'step', text: 'x' }])
  // Cut at 1,500 characters when written and when read; anything but a text is no detail.
  expect(parseHistory(addLine('', { at: NOV, kind: 'step', text: 'x', detail: 'y'.repeat(2000) }))[0]?.detail?.length).toBe(1500)
  expect(parseHistory(`${JSON.stringify({ at: NOV, kind: 'step', text: 'x', detail: 'z'.repeat(3000) })}\n`)[0]?.detail?.length).toBe(1500)
  expect(parseHistory(`${JSON.stringify({ at: NOV, kind: 'step', text: 'x', detail: 7 })}\n`)).toEqual([{ at: NOV, kind: 'step', text: 'x' }])
})

test("a project's plan text is read as one section per heading, and a step finds its own by name", () => {
  const text = [
    '﻿# Plan of alpha',
    '',
    'Three phases to a first release.',
    '',
    '## Phase 1: core',
    'Builds the core.  ',
    '',
    '',
    '',
    '- reads the config',
    '- writes the log',
    '',
    '##   phase 2:   Checks  ',
    'The size guard.',
    '## Later idea',
    'A web view.',
    '## Empty one',
    '',
  ].join('\r\n')
  const plan = parsePlanText(text)

  expect(plan).toEqual({
    intro: 'Three phases to a first release.',
    sections: [
      { name: 'Phase 1: core', text: 'Builds the core.\n\n- reads the config\n- writes the log' },
      { name: 'phase 2: Checks', text: 'The size guard.' },
      { name: 'Later idea', text: 'A web view.' },
      { name: 'Empty one', text: '' },
    ],
  })
  // By name, whatever the capitals and the spacing; nothing for a step without a section.
  expect(planDetail(plan, 'Phase 2: checks')).toBe('The size guard.')
  expect(planDetail(plan, 'Phase 3: release')).toBe(null)
  expect(planDetail(plan, 'Empty one')).toBe(null)
  // What belongs to no step is kept apart, not lost.
  expect(planExtras(plan, ['Phase 1: core', 'Phase 2: checks', 'Phase 3: release'])).toEqual([
    { name: 'Later idea', text: 'A web view.' },
  ])
})

test('a plan text that is empty, huge or no plan at all gives what it can and never throws', () => {
  expect(parsePlanText('')).toEqual({ intro: null, sections: [] })
  expect(parsePlanText('just a line')).toEqual({ intro: 'just a line', sections: [] })
  expect(parsePlanText(`## A\n${'x'.repeat(5000)}`).sections[0]?.text.length).toBe(3000)
  // The whole file is read up to 20,000 characters, and at most 60 sections.
  const many = Array.from({ length: 80 }, (_, index) => `## Step ${index}\ntext`).join('\n')
  expect(parsePlanText(many).sections.length).toBe(60)
  expect(parsePlanText(`## A\n${'line\n'.repeat(10_000)}`).sections[0]?.text.length).toBeLessThanOrEqual(3000)
})

test('a plan text that was cut says so where it was cut', () => {
  const MARK = '(cut here: longer than the window shows)'
  // One section over its limit: its last line is the mark.
  const long = parsePlanText(`## A\n${'x'.repeat(5000)}\n## B\nshort`)
  expect(long.sections[0]?.text.endsWith(`\n\n${MARK}`)).toBe(true)
  expect(long.sections[1]?.text).toBe('short')

  // A file over 20,000 characters: what lies behind that is not read, and
  // the section the cut falls into says so.
  const sections = Array.from({ length: 12 }, (_, index) => `## Step ${index}\n${'word '.repeat(480).trim()}`).join('\n')
  const cut = parsePlanText(sections)
  expect(sections.length).toBeGreaterThan(20_000)
  expect(cut.sections.length).toBeLessThan(12)
  expect(cut.sections.map(one => one.text).join('').length).toBeLessThan(20_100)
  expect(cut.sections.at(-1)?.text.endsWith(MARK)).toBe(true)
  expect(cut.sections.at(-2)?.text.endsWith(MARK)).toBe(false)
  // A text that fits has no mark.
  expect(parsePlanText('intro\n## A\ntext').sections[0]?.text).toBe('text')
})

test('a plan text keeps its lines whatever line ends the file has, and a heading inside a code block is text', () => {
  expect(parsePlanText('## A\rline one\rline two').sections).toEqual([{ name: 'A', text: 'line one\nline two' }])
  const fenced = parsePlanText('## A\nbefore\n```\n## not a step\n```\nafter\n## B\ntext')
  expect(fenced.sections).toEqual([
    { name: 'A', text: 'before\n```\n## not a step\n```\nafter' },
    { name: 'B', text: 'text' },
  ])
})

test('the history has one file per month, named by the UTC month of the line', () => {
  expect(historyName(NOV)).toBe('history-2026-11.jsonl')
  expect(historyName(DEC)).toBe('history-2026-12.jsonl')
  expect(historyName(DEC - 1)).toBe('history-2026-11.jsonl')
})

test('a line is appended as one JSON line, and line breaks in its text are flattened', () => {
  const first = addLine('', { at: NOV, kind: 'step', text: 'Wrote the tests' })
  const second = addLine(first, { at: NOV + 60_000, kind: 'merge', text: 'Merged #7\nfrom the page' })

  expect(first).toBe(`{"at":${NOV},"kind":"step","text":"Wrote the tests"}\n`)
  expect(second.split('\n')).toHaveLength(3)
  expect(parseHistory(second)).toEqual([
    { at: NOV, kind: 'step', text: 'Wrote the tests' },
    { at: NOV + 60_000, kind: 'merge', text: 'Merged #7 from the page' },
  ])
})

test('a file whose last line was cut off still takes a new line on a line of its own', () => {
  const cut = `{"at":${NOV},"kind":"step","text":"ok"}\n{"at":${NOV},"kind":"st`
  const added = addLine(cut, { at: NOV + 1, kind: 'step', text: 'after the cut' })

  expect(parseHistory(added).map(line => line.text)).toEqual(['ok', 'after the cut'])
})

test('lines that cannot be read are skipped, the others are kept', () => {
  const text = [
    `{"at":${NOV},"kind":"step","text":"good"}`,
    'not json',
    '{"at":"yesterday","kind":"step","text":"bad time"}',
    `{"at":${NOV},"kind":"whatever","text":"bad kind"}`,
    `{"at":${NOV},"kind":"answer"}`,
    '[]',
    '',
    `{"at":${NOV + 5},"kind":"answer","text":"also good","extra":true}`,
  ].join('\r\n')

  expect(parseHistory(text)).toEqual([
    { at: NOV, kind: 'step', text: 'good' },
    { at: NOV + 5, kind: 'answer', text: 'also good' },
  ])
  expect(parseHistory('')).toEqual([])
})

test('only history files are listed, the newest month first', () => {
  expect(
    historyNames([
      'summary.md',
      'history-2026-09.jsonl',
      'history-2026-11.jsonl',
      'history-2025-12.jsonl',
      'history-2026-11.jsonl.bak',
      'history-26-11.jsonl',
      'requests.json',
    ]),
  ).toEqual(['history-2026-11.jsonl', 'history-2026-09.jsonl', 'history-2025-12.jsonl'])
})

test('the newest lines come first, across months, up to the number asked for', () => {
  const line = (at: number, text: string) => JSON.stringify({ at, kind: 'step', text })
  const files = [
    [line(NOV, 'nov 1'), line(NOV + 2, 'nov 3'), line(NOV + 1, 'nov 2')].join('\n'),
    [line(NOV - 9_000_000_000, 'older 1'), line(NOV - 8_000_000_000, 'older 2')].join('\n'),
  ]

  expect(newestLines(files, 4).map(one => one.text)).toEqual(['nov 3', 'nov 2', 'nov 1', 'older 2'])
  expect(newestLines(files, 10)).toHaveLength(5)
  expect(newestLines([], 10)).toEqual([])
})
