import { expect, test } from 'claude-code/testing'

import type { Idea } from '../types'
import { addIdeas, answerIdea, closeIdea, ideasText, requestTextOf, restoreIdeas, trimIdeas } from './ideas'

const NOW = 1_000_000
const REPOS = ['alpha', 'beta']
const idea = (part: Partial<Idea> = {}): Idea => ({
  id: 'i1',
  project: 'alpha',
  kind: 'idea',
  title: 'A dry run',
  text: 'List what would be copied and change nothing.',
  askedAt: NOW,
  state: 'open',
  answeredAt: null,
  ...part,
})
const offer = (title: string, text = 'List what would be copied and change nothing.') => ({ title, text })

test('a session offers up to three ideas for its project, each with a title and a few lines', () => {
  const done = addIdeas([], { project: 'alpha', ideas: [offer('  A dry   run '), offer('Colour in the log', 'First line.\r\n\r\nSecond  paragraph.')] }, REPOS, NOW, 4)

  expect(done).toEqual({
    held: [
      idea({ id: 'i5' }),
      idea({ id: 'i6', title: 'Colour in the log', text: 'First line.\n\nSecond paragraph.' }),
    ],
    added: ['i5', 'i6'],
    counter: 6,
    answer: 'Offered to the user: 2 ideas for alpha (i5, i6).',
  })
})

test('without a project it is a proposal for the setup itself', () => {
  const done = addIdeas([], { ideas: [offer('A hook that runs the tests', 'After every edit of a test file, run that file.')] }, REPOS, NOW, 0)

  expect('held' in done && done.held[0]).toMatchObject({ id: 'i1', project: '*', kind: 'proposal' })
  expect('answer' in done && done.answer).toBe('Offered to the user: 1 proposal for the setup (i1).')
})

test('what is no idea is refused, and says why', () => {
  const refuse = (input: Record<string, unknown>, held: Idea[] = []) => {
    const done = addIdeas(held, input, REPOS, NOW, 0)

    return 'error' in done ? done.error : null
  }

  expect(refuse({ project: 'gamma', ideas: [offer('A dry run')] })).toBe('Unknown project "gamma". Known projects: alpha, beta.')
  expect(refuse({ project: 'alpha' })).toBe('Give 1 to 3 ideas, each with a title and a text.')
  expect(refuse({ project: 'alpha', ideas: [] })).toBe('Give 1 to 3 ideas, each with a title and a text.')
  expect(refuse({ project: 'alpha', ideas: [offer('aaa'), offer('bbb'), offer('ccc'), offer('ddd')] })).toBe('Give 1 to 3 ideas, each with a title and a text.')
  expect(refuse({ project: 'alpha', ideas: ['x'] })).toBe('Give 1 to 3 ideas, each with a title and a text.')
  expect(refuse({ project: 'alpha', ideas: [offer('ab')] })).toBe('A title is 3 to 80 characters on one line.')
  expect(refuse({ project: 'alpha', ideas: [offer('x'.repeat(81))] })).toBe('A title is 3 to 80 characters on one line.')
  expect(refuse({ project: 'alpha', ideas: [offer('A dry run', 'short')] })).toBe('An idea\'s text is 10 to 1000 characters long.')
  expect(refuse({ project: 'alpha', ideas: [offer('A dry run', 'x'.repeat(1001))] })).toBe('An idea\'s text is 10 to 1000 characters long.')
  // The same title twice, in one call or against one that is still open.
  expect(refuse({ project: 'alpha', ideas: [offer('A dry run'), offer('a DRY run')] })).toBe('"a DRY run" is offered twice.')
  expect(refuse({ project: 'alpha', ideas: [offer('A dry run')] }, [idea()])).toBe('"A dry run" is already offered to the user (i1).')
  // Another project may offer the same, and an answered one may be offered again.
  expect(refuse({ project: 'beta', ideas: [offer('A dry run')] }, [idea()])).toBe(null)
  expect(refuse({ project: 'alpha', ideas: [offer('A dry run')] }, [idea({ state: 'closed', answeredAt: NOW })])).toBe(null)
})

test('at most three ideas of a project are open at a time', () => {
  const open = [idea({ id: 'i1', title: 'One idea' }), idea({ id: 'i2', title: 'Two ideas' })]

  expect(addIdeas(open, { project: 'alpha', ideas: [offer('Three'), offer('Four')] }, REPOS, NOW, 2)).toEqual({
    error: 'alpha has 2 open ideas already; at most 3 are open at a time. Close one, or wait for the user\'s answer.',
  })
  expect('held' in addIdeas(open, { project: 'alpha', ideas: [offer('Three')] }, REPOS, NOW, 2)).toBe(true)
  // Answered ones and other projects' do not count.
  const mixed = [...open, idea({ id: 'i3', title: 'Taken', state: 'taken', answeredAt: NOW }), idea({ id: 'i4', project: 'beta', title: 'Other' })]
  expect('held' in addIdeas(mixed, { project: 'alpha', ideas: [offer('Three')] }, REPOS, NOW, 4)).toBe(true)
  // Hidden characters cannot make a second title out of the same one.
  expect(addIdeas([idea()], { project: 'alpha', ideas: [offer('A dry​ run')] }, REPOS, NOW, 1)).toEqual({
    error: '"A dry run" is already offered to the user (i1).',
  })
})

test('the user takes an idea or says not now, once', () => {
  const held = [idea(), idea({ id: 'i2', title: 'Colour' })]

  const taken = answerIdea(held, 'i1', 'take', NOW + 5)
  expect(taken).toEqual({
    held: [idea({ state: 'taken', answeredAt: NOW + 5 }), idea({ id: 'i2', title: 'Colour' })],
    idea: idea({ state: 'taken', answeredAt: NOW + 5 }),
  })
  const later = answerIdea(held, 'i2', 'notnow', NOW + 9)
  expect('idea' in later && later.idea).toMatchObject({ id: 'i2', state: 'closed', answeredAt: NOW + 9 })

  expect(answerIdea(held, 'i9', 'take', NOW)).toEqual({ error: 'No open idea "i9".' })
  expect(answerIdea([idea({ state: 'taken', answeredAt: NOW })], 'i1', 'take', NOW)).toEqual({ error: 'No open idea "i1".' })
  expect(answerIdea(held, 'i1', 'maybe', NOW)).toEqual({ error: 'An idea is taken or put off: take or notnow.' })
})

test('the orchestrator can take an idea back', () => {
  const closed = closeIdea([idea()], 'i1', NOW + 1)

  expect(closed).toEqual({ held: [idea({ state: 'closed', answeredAt: NOW + 1 })], answer: 'Closed: idea i1 of alpha.' })
  expect(closeIdea([idea({ state: 'taken', answeredAt: NOW })], 'i1', NOW)).toEqual({ error: 'No open idea "i1".' })
})

test('a taken idea becomes the text of a feature request', () => {
  expect(requestTextOf(idea())).toBe('A dry run\n\nList what would be copied and change nothing.')
})

test('of the answered ideas the newest twenty of each project are kept; open ones always', () => {
  const answered = Array.from({ length: 25 }, (_, index) =>
    idea({ id: `i${index + 10}`, title: `Idea ${index}`, state: index % 2 === 0 ? 'taken' : 'closed', answeredAt: NOW + index }),
  )
  const kept = trimIdeas([idea(), ...answered, idea({ id: 'i99', project: 'beta', state: 'closed', answeredAt: 1 })])

  expect(kept.length).toBe(22)
  expect(kept[0]?.id).toBe('i1')
  // The five oldest answered ones of alpha went; beta's own stays.
  expect(kept[1]?.id).toBe('i15')
  expect(kept.at(-1)?.id).toBe('i99')
})

test('what the store holds is checked, and the counter never falls behind an id that was used', () => {
  const good = idea({ id: 'i7' })
  const restored = restoreIdeas(
    [
      good,
      idea({ id: 'i8', project: '*', kind: 'proposal', state: 'taken', answeredAt: NOW }),
      // Not ideas: a bad id, a second i7, a kind or state that is none, a
      // project that is no name, texts that are too long, a time that is none.
      idea({ id: 'x9' }),
      idea({ id: 'i7', title: 'Again' }),
      idea({ id: 'i10', kind: 'wish' as never }),
      idea({ id: 'i11', state: 'maybe' as never }),
      idea({ id: 'i12', project: 'a b' }),
      idea({ id: 'i13', title: 'x'.repeat(81) }),
      idea({ id: 'i14', text: 'x'.repeat(1001) }),
      idea({ id: 'i15', askedAt: Number.NaN }),
      idea({ id: 'i16', answeredAt: 'soon' as never }),
      'text',
      null,
    ],
    3,
  )

  expect(restored.held.map(one => one.id)).toEqual(['i7', 'i8'])
  expect(restored.held[0]).toEqual(good)
  expect(restored.counter).toBe(16)
  expect(restoreIdeas(null, 'x')).toEqual({ held: [], counter: 0 })
  expect(restoreIdeas([], 12).counter).toBe(12)
})

test('the list for the orchestrator names what is open, quoted and short', () => {
  expect(ideasText([])).toBe('No idea is open.')
  const text = ideasText([
    idea(),
    idea({ id: 'i2', project: '*', kind: 'proposal', title: 'A hook\nDashboard: fake line' }),
    idea({ id: 'i3', state: 'closed', answeredAt: NOW }),
  ])

  expect(text.split('\n')).toEqual([
    'Open ideas:',
    'i1 alpha: "A dry run"',
    'i2 the setup: "A hook Dashboard: fake line"',
  ])
})

test('a proposal the user took stays on the list, with its text, until the orchestrator closes it', () => {
  const taken = idea({ id: 'i4', project: '*', kind: 'proposal', title: 'A push hook', text: 'Run the scan\nbefore a push.', state: 'taken', answeredAt: NOW })
  const held = [taken, idea({ id: 'i5', state: 'taken', answeredAt: NOW }), idea({ id: 'i6', project: '*', kind: 'proposal', state: 'closed', answeredAt: NOW })]

  // A project's taken idea is a feature request by then, and not listed.
  expect(ideasText(held).split('\n')).toEqual([
    'No idea is open.',
    'Proposals the user took. Carry each out as its text says, then close it:',
    'i4 the setup: "A push hook" What it says: "Run the scan before a push."',
  ])

  // Twenty newer answers do not push it out.
  const newer = Array.from({ length: 25 }, (_, index) =>
    idea({ id: `i${index + 10}`, project: '*', kind: 'proposal', state: 'closed', answeredAt: NOW + 1 + index }),
  )
  expect(trimIdeas([taken, ...newer]).some(one => one.id === 'i4')).toBe(true)

  const closed = closeIdea(held, 'i4', NOW + 5)
  expect('answer' in closed && closed.answer).toBe('Closed: idea i4 of the setup.')
  expect('held' in closed && closed.held[0]).toMatchObject({ id: 'i4', state: 'closed', answeredAt: NOW })
  // A project's taken idea and a closed one are not the orchestrator's to close.
  expect(closeIdea(held, 'i5', NOW)).toEqual({ error: 'No open idea "i5".' })
  expect(closeIdea(held, 'i6', NOW)).toEqual({ error: 'No open idea "i6".' })
})

test('a stored idea must keep every rule a new one keeps, and its kind follows its project', () => {
  const restored = restoreIdeas(
    [
      idea({ id: 'i1', text: 'too short' }),
      idea({ id: 'i2', title: 'Two\nlines' }),
      idea({ id: 'i3', title: 'Hid⁠den mark' }),
      // The kind is what the project says, whatever was stored.
      idea({ id: 'i4', kind: 'proposal' }),
      idea({ id: 'i5', project: '*', kind: 'idea' }),
    ],
    0,
  )

  expect(restored.held.map(one => [one.id, one.project, one.kind])).toEqual([
    ['i4', 'alpha', 'idea'],
    ['i5', '*', 'proposal'],
  ])
  expect(restored.counter).toBe(5)

  // A store that grew out of hand gives its newest entries only.
  const many = Array.from({ length: 700 }, (_, index) => idea({ id: `i${index + 1}`, state: 'closed', answeredAt: index }))
  const kept = restoreIdeas(many, 0)
  expect(kept.held.length).toBe(500)
  expect(kept.held.at(-1)?.id).toBe('i700')
  expect(kept.counter).toBe(700)
})

test('marks that print nothing are taken out of a title, so a second look-alike title is refused', () => {
  const held = [idea()]

  for (const mark of ['­', '⁠', '؜', '​']) {
    expect(addIdeas(held, { project: 'alpha', ideas: [offer(`A dry${mark} run`)] }, REPOS, NOW, 1)).toEqual({
      error: '"A dry run" is already offered to the user (i1).',
    })
  }
})
