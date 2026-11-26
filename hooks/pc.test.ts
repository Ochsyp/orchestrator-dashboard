import { expect, test } from 'claude-code/testing'

import { helperArgv, parseHelperLine, parsePcLine, portFor, takeLines } from './pc'

test('a reading becomes free and total memory in GB and the CPU percent', () => {
  expect(parsePcLine('2202009|16672358|87')).toEqual({
    freeGb: 2.1,
    totalGb: 15.9,
    cpu: 87,
  })
  expect(parsePcLine(' 2202009|16672358|87\r')).toEqual({
    freeGb: 2.1,
    totalGb: 15.9,
    cpu: 87,
  })
})

test('an odd or partial reading is no reading', () => {
  for (const line of ['', 'abc', '1|2', '1|2|3|4', '-1|2|3', '1,5|2|3', '1|2|x']) {
    expect(parsePcLine(line)).toBe(null)
  }
})

test('a reading with no memory at all is a failed reading, not 0 GB', () => {
  expect(parsePcLine('0|0|0')).toBe(null)
  expect(parsePcLine('5|0|10')).toBe(null)
})

test('the installed dashboard and its staging twin use different ports', () => {
  expect(portFor('dashboard')).toBe(47821)
  expect(portFor('dashboard-dev')).toBe(47822)
})

test('the helper is one node process, started from the mod folder on the given port', () => {
  expect(helperArgv('C:/mods/dashboard', 47821)).toEqual([
    'node',
    'C:/mods/dashboard/server/helper.mjs',
    '--port',
    '47821',
  ])
})

test('an action line hands on what the page sent, untouched', () => {
  expect(parseHelperLine('action {"type":"answer","id":"d1","answer":"Yes"}\r')).toEqual({
    kind: 'action',
    json: '{"type":"answer","id":"d1","answer":"Yes"}',
  })
  expect(parseHelperLine('action ')).toBe(null)
})

test('the helper lines are read as ready, busy or a PC reading', () => {
  expect(parseHelperLine('ready 47821 0123456789abcdef0123456789abcdef\r')).toEqual({
    kind: 'ready',
    port: 47821,
    token: '0123456789abcdef0123456789abcdef',
  })
  expect(parseHelperLine('busy 47821')).toEqual({ kind: 'busy', port: 47821 })
  expect(parseHelperLine('pc 2202009|16672358|87')).toEqual({
    kind: 'pc',
    pc: { freeGb: 2.1, totalGb: 15.9, cpu: 87 },
  })
})

test('output that arrives in pieces is put back together into whole lines', () => {
  const first = takeLines('', 'ready 47821 abc\npc 4194304|167')
  const second = takeLines(first.rest, '77216|12\n')

  expect(first).toEqual({ lines: ['ready 47821 abc'], rest: 'pc 4194304|167' })
  expect(second).toEqual({ lines: ['pc 4194304|16777216|12'], rest: '' })
})

test('a click as long as the helper takes comes back whole, however it is cut', () => {
  // The helper takes a click of up to 32,000 bytes (server/helper.mjs).
  const json = JSON.stringify({ type: 'step', checklist: 'c', step: 1, action: 'done', answer: 'x'.repeat(31_900) })
  const line = `action ${json}`
  const pieces = [line.slice(0, 7), line.slice(7, 16_000), line.slice(16_000), '\npc 1|2|3\n']
  let rest = ''
  const lines: string[] = []
  for (const piece of pieces) {
    const taken = takeLines(rest, piece)
    rest = taken.rest
    lines.push(...taken.lines)
  }

  expect(lines).toEqual([line, 'pc 1|2|3'])
  expect(parseHelperLine(lines[0] ?? '')).toEqual({ kind: 'action', json })
})

test('anything else the helper prints is ignored', () => {
  for (const line of ['', 'ready', 'ready x y', 'ready 47821 short', 'pc 1|2', 'pc 0|0|0', 'hello']) {
    expect(parseHelperLine(line)).toBe(null)
  }
})
