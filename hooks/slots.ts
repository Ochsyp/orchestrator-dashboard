// How many repo sessions may work at once, judged by this PC's load. CPU is
// the tight limit: three sessions by default, a fourth while the PC has been
// calm for a while, and no new start while it is busy. Pure rules: the recent
// PC readings and the number of working sessions in, the slots out.

import type { PcReading, Slots } from '../types'

const BASE_CAP = 3
const CALM_CPU = 60
const BUSY_CPU = 85
const CALM_MS = 5 * 60_000
const CALM_FREE_GB = 3
const LOW_FREE_GB = 2
// The helper reads the PC every 15 seconds. Three missed readings mean the
// last one says nothing about now.
const STALE_MS = 45_000
// A history that starts this close to the edge of the calm window covers it.
const EDGE_MS = 30_000
// How much of the past is kept: the calm window and a little more.
export const HISTORY_MS = 6 * 60_000

export const keepRecent = (history: PcReading[], reading: PcReading): PcReading[] =>
  [...history, reading].filter(one => one.at >= reading.at - HISTORY_MS)

export const slotsOf = (history: PcReading[], working: number, now: number): Slots => {
  const latest = history.at(-1)
  if (latest === undefined || now - latest.at > STALE_MS) {
    return {
      cap: BASE_CAP,
      working,
      free: Math.max(0, BASE_CAP - working),
      mayStart: true,
      reason: 'PC load unknown',
      isLoadKnown: false,
      isMemoryLow: false,
    }
  }

  const recent = history.filter(one => one.at >= now - CALM_MS)
  const coversWindow = history.some(one => one.at <= now - CALM_MS + EDGE_MS)
  const isCalm =
    coversWindow &&
    recent.every(one => one.cpu < CALM_CPU) &&
    latest.freeGb >= CALM_FREE_GB
  const cap = isCalm ? BASE_CAP + 1 : BASE_CAP
  const isBusy = latest.cpu >= BUSY_CPU
  const before = history.at(-2)

  return {
    cap,
    working,
    free: isBusy ? 0 : Math.max(0, cap - working),
    mayStart: !isBusy,
    reason: isBusy ? `no new starts: CPU ${latest.cpu}%` : null,
    isLoadKnown: true,
    // One low reading can be a moment; two in a row is the PC running short.
    isMemoryLow:
      before !== undefined && latest.freeGb < LOW_FREE_GB && before.freeGb < LOW_FREE_GB,
  }
}
