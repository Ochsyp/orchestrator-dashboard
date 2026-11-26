// When to ask GitHub whether any job of a commit's failed checks ran a step,
// and what of the answers is kept. The timing is shared by the lookup for
// pull requests and the one for drafted releases (both in register.tsx);
// the rest is the drafts' own.

import type { Draft, DraftStart } from '../types'
import { draftKey } from './model'

// After this many tries without an answer the checks count as started, as
// GitHub's own word "failed" says.
export const START_TRIES = 5
const START_MAX_AGE_MS = 30 * 60_000
// "Not started" is asked for again much sooner: once GitHub starts jobs
// again, a re-run on the same commit can fail for real within a minute.
const START_RECHECK_MS = 5 * 60_000

// Due when nothing is held for the commit, or the answer held is old.
export const isStartDue = (
  held: { hasStarted: boolean; at: number } | undefined,
  now: number,
): boolean =>
  held === undefined || now - held.at >= (held.hasStarted ? START_MAX_AGE_MS : START_RECHECK_MS)

// A drafted release a card shows whose checks read failed, with the commit
// its tag points at: one to ask about.
export type FailedDraft = { repo: string; tag: string; oid: string }

// A draft read before the dashboard asked for its commit has none, and is
// not asked about: its card reads as it always did.
export const failedDrafts = (shown: { repo: string; draft: Draft | null }[]): FailedDraft[] =>
  shown.flatMap(({ repo, draft }) =>
    draft !== null &&
    (draft.checks === 'FAILURE' || draft.checks === 'ERROR') &&
    draft.oid !== undefined &&
    draft.oid !== ''
      ? [{ repo, tag: draft.tagName, oid: draft.oid }]
      : [],
  )

// How the tries for one draft and commit are counted.
export const draftTryKey = (one: FailedDraft): string => `${draftKey(one.repo, one.tag)}@${one.oid}`

// A key starts with the repo and "@"; a repo name never holds one.
const repoOf = (key: string): string => key.slice(0, key.indexOf('@'))

// An answer is kept while its draft still reads failed at the commit it was
// asked about. A repo GitHub did not answer for keeps what it has: its
// drafts are unknown right now, not gone.
export const keepDraftStarts = (
  held: Record<string, DraftStart>,
  failed: FailedDraft[],
  isUnknown: (repo: string) => boolean,
): Record<string, DraftStart> =>
  Object.fromEntries(
    Object.entries(held).filter(
      ([key, one]) =>
        isUnknown(repoOf(key)) ||
        failed.some(draft => draftKey(draft.repo, draft.tag) === key && draft.oid === one.headOid),
    ),
  )

export const keepDraftTries = (
  tries: Record<string, number>,
  failed: FailedDraft[],
  isUnknown: (repo: string) => boolean,
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(tries).filter(
      ([key]) => isUnknown(repoOf(key)) || failed.some(draft => draftTryKey(draft) === key),
    ),
  )
