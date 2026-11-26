import { expect, test } from 'claude-code/testing'

import { addUntold, againText, dropUntold, enteredBefore, handOver, restoreUntold, sentAgain } from './hand'
import type { Untold } from './hand'

const NOW = 50_000_000

// A promise the test settles by hand, like a prompt the engine still holds.
const held = <T>() => {
  let resolve: (value: T) => void = () => {}
  let reject: (cause: unknown) => void = () => {}
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })

  return { promise, resolve, reject }
}

// Lets everything that is ready to run finish.
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
}

const never = (): Promise<void> => new Promise(() => {})
const atOnce = (): Promise<void> => Promise.resolve()

test('a prompt the session takes at once is in', async () => {
  expect(await handOver(() => Promise.resolve({}), never)).toBe('in')
})

test('a prompt that a hook dropped is refused', async () => {
  expect(await handOver(() => Promise.resolve({ drop: 'no' }), never)).toBe('refused')
})

test('a submit that rejects or throws is refused', async () => {
  expect(await handOver(() => Promise.reject(new Error('gone')), never)).toBe('refused')
  expect(
    await handOver(() => {
      throw new Error('no prompt here')
    }, never),
  ).toBe('refused')
})

test('a prompt the session has not taken when the wait ends is queued, and nothing waits for it', async () => {
  const marks: string[] = []
  const how = await handOver(() => new Promise(() => {}), atOnce, {
    onQueued: () => marks.push('queued'),
    onLate: isIn => marks.push(`late ${isIn}`),
  })
  await settle()

  expect(how).toBe('queued')
  expect(marks).toEqual(['queued'])
})

test('what becomes of a queued prompt is said once, after it was noted as queued', async () => {
  const taken = held<{ drop?: unknown }>()
  const marks: string[] = []
  const how = await handOver(() => taken.promise, atOnce, {
    onQueued: () => marks.push('queued'),
    onLate: isIn => marks.push(`late ${isIn}`),
  })
  taken.resolve({})
  await settle()

  expect(how).toBe('queued')
  expect(marks).toEqual(['queued', 'late true'])
})

test('a queued prompt that is dropped or fails later is said as not in', async () => {
  const dropped = held<{ drop?: unknown }>()
  const failed = held<{ drop?: unknown }>()
  const marks: string[] = []
  await handOver(() => dropped.promise, atOnce, { onLate: isIn => marks.push(`dropped ${isIn}`) })
  await handOver(() => failed.promise, atOnce, { onLate: isIn => marks.push(`failed ${isIn}`) })
  dropped.resolve({ drop: 'a hook said no' })
  failed.reject(new Error('gone'))
  await settle()

  expect(marks).toEqual(['dropped false', 'failed false'])
})

test('a wait that fails ends the waiting all the same', async () => {
  expect(await handOver(() => new Promise(() => {}), () => Promise.reject(new Error('aborted')))).toBe('queued')
})

test('a note that throws does not undo the hand-over', async () => {
  const how = await handOver(() => new Promise(() => {}), atOnce, {
    onQueued: () => {
      throw new Error('store is gone')
    },
  })

  expect(how).toBe('queued')
})

const one = (key: string, at = NOW, text = `Dashboard: message ${key}`): Untold => ({ key, text, at })

test('a queued message is kept once per key, the newest forty', () => {
  expect(addUntold([one('a')], one('b'))).toEqual([one('a'), one('b')])
  expect(addUntold([one('a'), one('b')], one('a', NOW + 5))).toEqual([one('b'), one('a', NOW + 5)])

  const many = Array.from({ length: 45 }, (_, index) => one(`k${index}`)).reduce(addUntold, [] as Untold[])
  expect(many.length).toBe(40)
  expect(many[0]?.key).toBe('k5')
  expect(many[39]?.key).toBe('k44')
})

test('a message that was taken or refused leaves the list', () => {
  expect(dropUntold([one('a'), one('b')], 'a')).toEqual([one('b')])
  expect(dropUntold([one('a')], 'x')).toEqual([one('a')])
})

test('a turn that starts takes in every message that waited before it', () => {
  const list = [one('a', NOW - 10), one('b', NOW), one('c', NOW + 10)]

  // One handed over in the very moment the turn began is not yet in it.
  expect(enteredBefore(list, NOW)).toEqual([one('b', NOW), one('c', NOW + 10)])
  expect(enteredBefore([], NOW)).toEqual([])
})

test('a stored list is checked entry by entry, and anything else is an empty list', () => {
  expect(restoreUntold([one('a'), { key: 'b' }, 7, { key: '', text: 'x', at: 1 }, one('c')])).toEqual([
    one('a'),
    one('c'),
  ])
  expect(restoreUntold({ key: 'a' })).toEqual([])
  // When it was first sent is kept; anything else in that place is dropped.
  expect(restoreUntold([{ ...one('a'), first: 5 }, { ...one('b'), first: 'x' }])).toEqual([
    { ...one('a'), first: 5 },
    one('b'),
  ])
  expect(restoreUntold(undefined)).toEqual([])
  expect(restoreUntold([{ key: 'a', text: 'x'.repeat(9000), at: 1 }])).toEqual([])
  expect(restoreUntold(Array.from({ length: 60 }, (_, index) => one(`k${index}`))).length).toBe(40)
})

test('nothing is sent again when nothing waited', () => {
  expect(againText([], NOW)).toBeNull()
})

test('what waited when the app closed is sent again as one message that says so', () => {
  const text = againText([one('a', NOW - 600_000, 'Dashboard: first\nline two'), one('b', NOW - 60_000)], NOW)

  expect(text).toBe(
    [
      'Dashboard: the dashboard started again while 2 messages for this session were still waiting, so they are sent again here.',
      'A message may reach you twice, or may have reached you before that start. Check what you already did, and act on each only once.',
      '',
      'Message 1 of 2, first sent 10 min ago:',
      'Dashboard: first',
      'line two',
      '',
      'Message 2 of 2, first sent 60 s ago:',
      'Dashboard: message b',
    ].join('\n'),
  )
  expect(againText([one('a', NOW - 60_000)], NOW)?.split('\n')[0]).toBe(
    'Dashboard: the dashboard started again while 1 message for this session was still waiting, so it is sent again here.',
  )
})

test('a message that is sent again keeps when it was first sent, also the second time', () => {
  const once = sentAgain([one('a', NOW - 600_000)], NOW)
  const twice = sentAgain(once, NOW + 60_000)

  expect(once).toEqual([{ ...one('a', NOW), first: NOW - 600_000 }])
  expect(twice).toEqual([{ ...one('a', NOW + 60_000), first: NOW - 600_000 }])
  expect(againText(twice, NOW + 60_000)?.includes('first sent 11 min ago')).toBe(true)
})
