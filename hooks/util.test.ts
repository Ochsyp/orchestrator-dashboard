import { expect, test } from 'claude-code/testing'

import { isObject, serially } from './util'

test('only a plain object is an object, never null or a list', () => {
  expect(isObject({})).toBe(true)
  expect(isObject({ a: 1 })).toBe(true)
  for (const value of [null, undefined, [], [1], 'x', 1, true]) {
    expect(isObject(value)).toBe(false)
  }
})

test('tasks handed in line run one at a time, in the order they came', async () => {
  const inLine = serially()
  const seen: string[] = []
  let letFirstGo: () => void = () => {}
  const first = inLine(async () => {
    seen.push('first starts')
    await new Promise<void>(resolve => {
      letFirstGo = resolve
    })
    seen.push('first ends')

    return 1
  })
  const second = inLine(async () => {
    seen.push('second runs')

    return 2
  })
  // Let the first task reach its wait.
  await Promise.resolve()
  await Promise.resolve()

  expect(seen).toEqual(['first starts'])
  letFirstGo()
  expect(await first).toBe(1)
  expect(await second).toBe(2)
  expect(seen).toEqual(['first starts', 'first ends', 'second runs'])
})

test('a task that fails rejects its own promise and does not stop the next', async () => {
  const inLine = serially()
  const failed = inLine(async () => {
    throw new Error('the disk is full')
  })
  const next = inLine(async () => 'written')

  await expect(failed).rejects.toThrow('the disk is full')
  expect(await next).toBe('written')
})
