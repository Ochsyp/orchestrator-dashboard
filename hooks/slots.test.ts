import { expect, test } from 'claude-code/testing'

import { HISTORY_MS, keepRecent, slotsOf } from './slots'
import type { PcReading } from '../types'

const NOW = 10_000_000
const MINUTE = 60_000

// One reading every 15 seconds, the newest at `NOW`, going back `minutes`.
const readings = (minutes: number, cpu: number, freeGb = 6): PcReading[] =>
  Array.from({ length: minutes * 4 + 1 }, (_, index) => ({
    cpu,
    freeGb,
    at: NOW - (minutes * 4 - index) * 15_000,
  }))

test('without a PC reading the cap is 6 and the load counts as unknown', () => {
  expect(slotsOf([], 1, NOW)).toEqual({
    cap: 6,
    working: 1,
    free: 5,
    mayStart: true,
    reason: 'PC load unknown',
    isLoadKnown: false,
    isMemoryLow: false,
  })
})

test('a stale reading is not trusted, however calm it was', () => {
  const old = readings(5, 10).map(one => ({ ...one, at: one.at - MINUTE }))

  expect(slotsOf(old, 0, NOW)).toMatchObject({ cap: 6, isLoadKnown: false, reason: 'PC load unknown' })
})

test('a calm PC with memory free allows a seventh session', () => {
  expect(slotsOf(readings(5, 40), 6, NOW)).toMatchObject({
    cap: 7,
    free: 1,
    mayStart: true,
    reason: null,
    isLoadKnown: true,
  })
})

test('the seventh slot needs five calm minutes, every reading under 60% and 3 GB free', () => {
  const oneSpike = readings(5, 40).map((one, index) => (index === 7 ? { ...one, cpu: 60 } : one))

  expect(slotsOf(readings(2, 40), 0, NOW).cap).toBe(6)
  expect(slotsOf(oneSpike, 0, NOW).cap).toBe(6)
  expect(slotsOf(readings(5, 40, 2.9), 0, NOW).cap).toBe(6)
  expect(slotsOf(readings(5, 59, 3), 0, NOW).cap).toBe(7)
})

test('at 85% CPU or more nothing new may start', () => {
  const busy = [...readings(5, 40).slice(0, -1), { cpu: 85, freeGb: 6, at: NOW }]

  expect(slotsOf(busy, 1, NOW)).toMatchObject({
    cap: 6,
    free: 0,
    mayStart: false,
    reason: 'no new starts: CPU 85%',
  })
  expect(slotsOf([{ cpu: 84, freeGb: 6, at: NOW }], 1, NOW)).toMatchObject({ free: 5, mayStart: true })
})

test('free slots never go below zero', () => {
  expect(slotsOf(readings(1, 70), 8, NOW)).toMatchObject({ cap: 6, working: 8, free: 0 })
})

test('memory is low only when two readings in a row show under 2 GB free', () => {
  const low = { cpu: 50, freeGb: 1.9, at: NOW }
  const before = { cpu: 50, freeGb: 1.8, at: NOW - 15_000 }
  const fine = { cpu: 50, freeGb: 2, at: NOW - 15_000 }

  expect(slotsOf([before, low], 0, NOW).isMemoryLow).toBe(true)
  expect(slotsOf([fine, low], 0, NOW).isMemoryLow).toBe(false)
  expect(slotsOf([low], 0, NOW).isMemoryLow).toBe(false)
})

test('the history keeps the readings of the last minutes and drops older ones', () => {
  const kept = keepRecent(readings(10, 40), { cpu: 41, freeGb: 6, at: NOW + 15_000 })

  expect(kept.at(-1)).toEqual({ cpu: 41, freeGb: 6, at: NOW + 15_000 })
  expect(kept.every(one => one.at >= NOW + 15_000 - HISTORY_MS)).toBe(true)
  expect(kept.length).toBe(HISTORY_MS / 15_000 + 1)
})
