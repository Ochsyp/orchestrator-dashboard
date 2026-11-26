// Handing a message to the session without ever waiting on the engine.
//
// `$.prompt.submit` resolves when the prompt enters, which is once the
// session is idle. Prompts that enter bundled into one turn do not all
// resolve: of a bundle only the last one was seen to. So nothing may wait
// for that answer. What the user clicked is saved first, the hand-over gets
// a short wait, and a prompt the engine still holds then counts as handed
// over. It is listed from before the hand-over until it is known to be in,
// so that a dashboard that stops in between loses none: the next start
// sends the list again.

import { age } from './view'

export type Handed = 'in' | 'queued' | 'refused'

// `onQueued` runs before anything can be said of the prompt later, so
// whatever it notes is never left behind by an `onLate` that came first.
export const handOver = async (
  submit: () => Promise<{ drop?: unknown }>,
  wait: () => Promise<void>,
  later: { onQueued?: () => void; onLate?: (isIn: boolean) => void } = {},
): Promise<Handed> => {
  let sent: Promise<boolean>
  try {
    sent = submit().then(
      answer => answer.drop === undefined,
      () => false,
    )
  } catch {
    return 'refused'
  }
  const first = await Promise.race([
    sent,
    wait().then(
      () => null,
      () => null,
    ),
  ])
  if (first !== null) return first ? 'in' : 'refused'

  try {
    later.onQueued?.()
  } catch {
    // A note that fails must not undo the hand-over: the engine has the prompt.
  }
  void sent.then(isIn => later.onLate?.(isIn)).catch(() => {})

  return 'queued'
}

// A message that is not known to be in: its whole text, so it can be sent
// again, and when it was handed over. `first` is when that happened the
// first time, for one that a start has sent again.
export type Untold = { key: string; text: string; at: number; first?: number }

const UNTOLD_KEPT = 40
// The longest message the dashboard writes is an answer with its question;
// anything longer in the store was not written by it.
const MAX_UNTOLD_TEXT = 8000

export const addUntold = (list: Untold[], one: Untold): Untold[] =>
  [...list.filter(other => other.key !== one.key), one].slice(-UNTOLD_KEPT)

export const dropUntold = (list: Untold[], key: string): Untold[] => list.filter(one => one.key !== key)

// A turn of the main loop takes in every prompt that waited when it
// started. One handed over later is still to come, and so is one handed
// over in that very moment: kept once too often costs a repeat that says
// so, dropped once too early costs the message.
export const enteredBefore = (list: Untold[], turnAt: number): Untold[] => list.filter(one => one.at >= turnAt)

// Handed over once more at `nowMs`: a turn that started before that has not
// taken it in, and when it was first sent is kept for the wording.
export const sentAgain = (list: Untold[], nowMs: number): Untold[] =>
  list.map(one => ({ ...one, first: one.first ?? one.at, at: nowMs }))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const restoreUntold = (stored: unknown): Untold[] => {
  const held: Untold[] = []
  for (const one of Array.isArray(stored) ? stored : []) {
    const isGood =
      isRecord(one) &&
      typeof one.key === 'string' &&
      one.key !== '' &&
      typeof one.text === 'string' &&
      one.text !== '' &&
      one.text.length <= MAX_UNTOLD_TEXT &&
      Number.isFinite(one.at)
    if (!isGood) continue

    const kept: Untold = { key: one.key as string, text: one.text as string, at: one.at as number }
    held.push(Number.isFinite(one.first) ? { ...kept, first: one.first as number } : kept)
  }

  return held.slice(-UNTOLD_KEPT)
}

// The one message a start sends for what was not known to be in when the
// dashboard stopped. It claims no more than that: the dashboard cannot know
// whether the app closed or only the mod was loaded again, nor which of the
// messages the session had already taken.
export const againText = (list: Untold[], nowMs: number): string | null => {
  if (list.length === 0) return null

  const total = list.length
  const head =
    total === 1
      ? 'Dashboard: the dashboard started again while 1 message for this session was still waiting, so it is sent again here.'
      : `Dashboard: the dashboard started again while ${total} messages for this session were still waiting, so they are sent again here.`

  return [
    head,
    'A message may reach you twice, or may have reached you before that start. Check what you already did, and act on each only once.',
    ...list.flatMap((one, index) => [
      '',
      `Message ${index + 1} of ${total}, first sent ${age(one.first ?? one.at, nowMs)}:`,
      one.text,
    ]),
  ].join('\n')
}
