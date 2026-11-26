// When the dashboard wakes the orchestrator by itself: a pull request's
// checks have finished, or a project shown as working has reported nothing
// for a while. Each wake has a key, and a key that was sent is never sent
// again, so an event wakes the session once however often it is seen.

import type { Checks } from '../types'

// `keys` are all the events one wake stands for; `key` is the first of them.
export type Wake = { key: string; keys: string[]; text: string }

const MINUTE = 60_000
// Minutes of silence that wake, longest first. After the last one nothing
// more is sent until the project is reported again.
const SILENCE_STAGES: readonly number[] = [60, 20]
// The same for a project that waits for a long run of its own: one wake,
// after a time no test run or build of these projects takes.
const WAITING_STAGES: readonly number[] = [90]
// Tokens used this recently mean the session is at work: no silence wake.
const ACTIVE_MINUTES = 20
const NOT_THE_USER =
  'This is an event from the dashboard, not a message from the user. Act on it by your rules.'

// What is told about finished checks, as [the end of the key, the words].
// Checks that read failed are one of two things: a job ran and failed, or
// GitHub started no job at all (`hasStarted` false). While that is not known
// (null) nothing is told, so the session is never sent to fix what no code
// change can fix.
const resultOf = (checks: Checks, hasStarted: boolean | null): readonly [string, string] | null =>
  checks === 'SUCCESS'
    ? ['green', 'green']
    : checks !== 'FAILURE' && checks !== 'ERROR'
      ? null
      : hasStarted === null
        ? null
        : hasStarted
          ? ['failing', 'failing']
          : ['unstarted', 'not started by GitHub']

// Checks GitHub never starts stay unstarted on every push to the pull
// request, so a new commit brings no news: that is told once per pull
// request, and its key names no commit. Green and failing are told per commit.
const keyOf = (pr: { repo: string; number: number; headOid: string }, result: string): string =>
  result === 'unstarted'
    ? `checks:${pr.repo}#${pr.number}:unstarted`
    : `checks:${pr.repo}#${pr.number}@${pr.headOid}:${result}`

// A "not started" sent under the key form that named the commit counts as
// told for the whole pull request too.
const isTold = (key: string, pr: { repo: string; number: number }, sent: readonly string[]): boolean =>
  sent.includes(key) ||
  (key.endsWith(':unstarted') &&
    sent.some(one => one.startsWith(`checks:${pr.repo}#${pr.number}@`) && one.endsWith(':unstarted')))

// At most one wake, however many pull requests' checks finished: a batch of
// them (a start with several open ones, Dependabot's updates after a merge)
// is one message that lists each, not one message apiece.
export const checkWakes = (
  prs: { repo: string; number: number; headOid: string; checks: Checks; hasStarted: boolean | null }[],
  sent: readonly string[],
): Wake[] => {
  const due = prs.flatMap(pr => {
    const result = resultOf(pr.checks, pr.hasStarted)
    if (result === null) return []

    const key = keyOf(pr, result[0])

    return isTold(key, pr, sent)
      ? []
      : [{ key, words: `${pr.repo} #${pr.number}: ${result[1]} (commit ${pr.headOid.slice(0, 7)})` }]
  })
  const first = due[0]
  if (first === undefined) return []

  const keys = due.map(one => one.key)

  return [
    {
      key: first.key,
      keys,
      text:
        due.length === 1
          ? `Dashboard: checks finished on ${first.words}.\n${NOT_THE_USER}`
          : `Dashboard: checks finished on ${due.length} pull requests:\n${due.map(one => `- ${one.words}`).join('\n')}\n${NOT_THE_USER}`,
    },
  ]
}

// The sent keys, at most `max`, newest kept. A "not started" key of a pull
// request that is still open always stays (beside the `max`): it names no
// commit, and once pruned the next push would tell it again. However many
// of those stay, a quarter of `max` is left for the newest other keys: a
// wake just sent that was forgotten at once would be sent again.
export const keepWakes = (
  keys: readonly string[],
  isOpen: (repo: string, number: number) => boolean,
  max: number,
): string[] => {
  const isKept = (key: string): boolean => {
    const found = /^checks:([^#]+)#(\d+)(?:@[^:]*)?:unstarted$/.exec(key)

    return found !== null && isOpen(found[1] ?? '', Number(found[2]))
  }
  const room = Math.max(max - keys.filter(isKept).length, Math.ceil(max / 4))
  const others = keys.filter(key => !isKept(key))
  const newest = new Set(others.slice(-room))

  return keys.filter(key => isKept(key) || newest.has(key))
}

// `at` is when the project was last reported (a status or a finished step).
// A project reported as waiting for its own run is expected to be silent:
// it wakes once, and only after the longer time.
// `activeAt` is the start of the project's newest five-minute bucket of
// tokens, as the count last found it: a session that used tokens that
// recently is at work, whatever it reported.
export const silenceWakes = (
  working: { repo: string; text: string; at: number; isWaiting?: boolean; activeAt?: number | null }[],
  sent: readonly string[],
  now: number,
): Wake[] =>
  working.flatMap(project => {
    const activeAt = project.activeAt
    if (typeof activeAt === 'number' && now - activeAt < ACTIVE_MINUTES * MINUTE) return []

    const stages = project.isWaiting === true ? WAITING_STAGES : SILENCE_STAGES
    const stage = stages.find(minutes => now - project.at >= minutes * MINUTE)
    if (stage === undefined) return []

    const keyAt = (minutes: number): string => `silence:${project.repo}@${project.at}:${minutes}`
    // A later stage that was sent covers the earlier ones too.
    if (stages.some(minutes => minutes >= stage && sent.includes(keyAt(minutes)))) return []

    const shownAs = project.isWaiting === true ? 'waiting for its own run' : 'working'

    return [
      {
        key: keyAt(stage),
        keys: [keyAt(stage)],
        text: `Dashboard: no report from ${project.repo} for ${stage} minutes. It is shown as ${shownAs}: ${JSON.stringify(project.text)}.\n${NOT_THE_USER}`,
      },
    ]
  })
