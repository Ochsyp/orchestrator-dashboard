// The link to the dashboard's helper process (server/helper.mjs): how it is
// started and how the lines it prints are read. The helper serves the page
// and reports this PC's memory and CPU load.

import type { Pc } from '../types'

export type { Pc } from '../types'

// One fixed port, so the page keeps the same address. A helper that finds it
// taken, by any program, says "busy" and leaves. A copy of the mod under another
// name (the staging twin used while building) gets the next port. Both read
// and write the same .claude/orchestrator folder, so do not switch both on
// at once.
export const portFor = (modName: string): number => (modName === 'dashboard' ? 47821 : 47822)

export const helperArgv = (root: string, port: number): readonly string[] => [
  'node',
  `${root}/server/helper.mjs`,
  '--port',
  String(port),
]

// The program that counts the tokens of the projects' sessions
// (server/usage.mjs). Its time budget stays well under the time the mod
// waits for it; what it does not reach it reads at its next run. `own` is
// the folder the orchestrator's session works in: with it, that session's
// tokens are counted too.
export const usageArgv = (
  root: string,
  plan: string,
  transcripts: string,
  out: string,
  own = '',
): readonly string[] => [
  'node',
  `${root}/server/usage.mjs`,
  '--plan',
  plan,
  '--transcripts',
  transcripts,
  '--out',
  out,
  '--budget-ms',
  '45000',
  ...(own === '' ? [] : ['--own', own]),
]

export type HelperLine =
  | { kind: 'ready'; port: number; token: string }
  | { kind: 'busy'; port: number }
  | { kind: 'pc'; pc: Pc }
  // A click on the page, as the JSON the page sent. actions.ts checks it.
  | { kind: 'action'; json: string }

const KB_PER_GB = 1024 * 1024
const ACTION = 'action '
const READING = /^\s*(\d+)\|(\d+)\|(\d+)\s*$/
const READY = /^ready (\d+) ([0-9a-f]{32})\s*$/
const BUSY = /^busy (\d+)\s*$/

const toGb = (kb: number): number => Math.round((kb / KB_PER_GB) * 10) / 10

// Anything that is not exactly three whole numbers is no reading, and so is
// a PC with no memory at all: that is a failed reading, not 0 GB.
export const parsePcLine = (line: string): Pc | null => {
  const found = READING.exec(line)
  if (!found || Number(found[2]) === 0) return null

  return {
    freeGb: toGb(Number(found[1])),
    totalGb: toGb(Number(found[2])),
    cpu: Number(found[3]),
  }
}

export const parseHelperLine = (line: string): HelperLine | null => {
  const ready = READY.exec(line)
  if (ready) return { kind: 'ready', port: Number(ready[1]), token: ready[2] ?? '' }

  const busy = BUSY.exec(line)
  if (busy) return { kind: 'busy', port: Number(busy[1]) }

  if (line.startsWith(ACTION)) {
    const json = line.slice(ACTION.length).trim()

    return json === '' ? null : { kind: 'action', json }
  }

  const pc = line.startsWith('pc ') ? parsePcLine(line.slice(3)) : null

  return pc === null ? null : { kind: 'pc', pc }
}

// Output arrives in pieces that need not end at a line break. This returns
// the whole lines so far and keeps the unfinished tail for the next piece.
export const takeLines = (rest: string, text: string): { lines: string[]; rest: string } => {
  const parts = (rest + text).split('\n')
  const tail = parts.pop() ?? ''

  return { lines: parts, rest: tail }
}
