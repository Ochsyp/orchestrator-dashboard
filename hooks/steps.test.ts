import { expect, test } from 'claude-code/testing'

import type { Checklist, ListEnd } from '../types'
import {
  activeIndex,
  advance,
  closeChecklist,
  endList,
  fingerprintOf,
  goList,
  guessAnswerLines,
  isUsersTurn,
  markFixing,
  NEEDS_ANSWER,
  openChecklist,
  pageStep,
  postAfter,
  postChain,
  restoreChecklists,
  restoreEnds,
  runCheck,
  runResult,
  savedFormOf,
  updateStep,
  waitOf,
  waitWords,
} from './steps'

const REPOS = ['alpha', 'beta']
const NOW = Date.parse('2026-11-13T12:00:00Z')
const SERVER = { text: 'Fetch the new tag.', command: 'sudo git -C /opt/tool fetch --tags origin', where: '  on the   server ' }

test('a command for another machine keeps its place, is shown for copying, and is never run from here', () => {
  const done = openChecklist({ project: 'alpha', title: 'On the server', steps: [SERVER] }, [], REPOS, NOW, 'c1')
  if ('error' in done) throw new Error(done.error)
  const refused = (step: Record<string, unknown>) =>
    'error' in openChecklist({ project: 'alpha', title: 't', steps: [step] }, [], REPOS, NOW, 'c1')

  expect(done.checklist.steps[0]).toMatchObject({ kind: 'command', command: SERVER.command, where: 'on the server' })
  // The right fingerprint and the current step, and still no run.
  expect(
    runCheck(done.held, { checklist: 'c1', step: 1, fingerprint: fingerprintOf('c1', 1, SERVER.command), confirmed: true }, new Set()),
  ).toEqual({ error: 'This command is not for this PC (on the server): copy it and run it there.' })
  // A place belongs to a command, and is a few plain words.
  expect(refused({ text: 'x', where: 'on the server' })).toBe(true)
  expect(refused({ text: 'x', command: 'ls', where: 7 })).toBe(true)
  expect(refused({ text: 'x', command: 'ls', where: '   ' })).toBe(true)
  expect(refused({ text: 'x', command: 'ls', where: 'x'.repeat(61) })).toBe(true)
  expect(refused({ text: 'x', command: 'ls', where: 'x'.repeat(60) })).toBe(false)
  // It survives a restart, and a damaged one takes its list with it.
  expect(restoreChecklists(done.held, null, 1).held[0]?.steps[0]?.where).toBe('on the server')
  const damaged = [{ ...done.checklist, steps: [{ ...done.checklist.steps[0], where: 'a\nb' }] }]
  expect(restoreChecklists(damaged, null, 1).held).toEqual([])
  const misplaced = [{ ...done.checklist, steps: [{ kind: 'do', text: 'x', state: 'current', where: 'on the server' }] }]
  expect(restoreChecklists(misplaced, null, 1).held).toEqual([])
})

test('a step may ask for an answer: a short label on one line, with or without a command', () => {
  const posted = (step: Record<string, unknown>) =>
    openChecklist({ project: 'alpha', title: 't', steps: [step] }, [], REPOS, NOW, 'c1')
  const refused = (step: Record<string, unknown>) => 'error' in posted(step)

  const both = posted({ text: 'Run the tests.', command: 'npm test', asks: '  the last line\n it   printed ' })
  expect('held' in both && both.held[0]?.steps[0]).toMatchObject({ kind: 'command', asks: 'the last line it printed' })
  const plain = posted({ text: 'Read the label.', asks: 'the serial number' })
  expect('held' in plain && plain.held[0]?.steps[0]).toMatchObject({ kind: 'do', asks: 'the serial number' })
  // A step that asks for nothing carries no label at all.
  const none = posted({ text: 'Look.' })
  expect('held' in none && 'asks' in (none.held[0]?.steps[0] ?? {})).toBe(false)
  // 3 to 80 characters of text, and nothing else.
  expect(refused({ text: 'x', asks: 7 })).toBe(true)
  expect(refused({ text: 'x', asks: true })).toBe(true)
  expect(refused({ text: 'x', asks: '   ' })).toBe(true)
  expect(refused({ text: 'x', asks: 'ab' })).toBe(true)
  expect(refused({ text: 'x', asks: 'x'.repeat(81) })).toBe(true)
  expect(refused({ text: 'x', asks: 'abc' })).toBe(false)
  expect(refused({ text: 'x', asks: 'x'.repeat(80) })).toBe(false)
  expect(posted({ text: 'x', asks: 'ab' })).toEqual({
    error: '"asks" says what the user types, 3 to 80 characters on one line, such as "the last line it printed".',
  })
  // It survives a restart; a damaged one takes its list with it.
  if ('error' in both) throw new Error(both.error)
  expect(restoreChecklists(both.held, null, 1).held[0]?.steps[0]?.asks).toBe('the last line it printed')
  const damaged = (asks: unknown) => restoreChecklists([{ ...both.checklist, steps: [{ ...both.checklist.steps[0], asks }] }], null, 1).held
  expect(damaged('a\nb c')).toEqual([])
  expect(damaged('ab')).toEqual([])
  expect(damaged(7)).toEqual([])
})

test('a step that asks may say how many lines the answer is expected to have, 1 to 20', () => {
  const posted = (step: Record<string, unknown>) =>
    openChecklist({ project: 'alpha', title: 't', steps: [step] }, [], REPOS, NOW, 'c1')
  const ASKS = { text: 'Run the tests.', command: 'npm test', asks: 'the error lines' }

  const six = posted({ ...ASKS, asksLines: 6 })
  if ('error' in six) throw new Error(six.error)
  expect(six.checklist.steps[0]).toMatchObject({ asks: 'the error lines', asksLines: 6 })
  for (const lines of [1, 20]) expect('held' in posted({ ...ASKS, asksLines: lines })).toBe(true)
  // Without it the step carries none: the page guesses from the label.
  const none = posted(ASKS)
  expect('held' in none && 'asksLines' in (none.held[0]?.steps[0] ?? {})).toBe(false)

  const SAID = { error: '"asksLines" is how many lines the answer is expected to have, a whole number from 1 to 20.' }
  for (const lines of [0, 21, 2.5, -1, '4', true, null, Number.NaN]) {
    expect(posted({ ...ASKS, asksLines: lines })).toEqual(SAID)
  }
  expect(posted({ text: 'x', asksLines: 4 })).toEqual({ error: '"asksLines" belongs to a step with "asks".' })

  // It survives a restart; a damaged one takes its list with it.
  expect(restoreChecklists(six.held, null, 1).held[0]?.steps[0]?.asksLines).toBe(6)
  const damaged = (step: Record<string, unknown>) =>
    restoreChecklists([{ ...six.checklist, steps: [{ ...six.checklist.steps[0], ...step }] }], null, 1).held
  expect(damaged({ asksLines: 0 })).toEqual([])
  expect(damaged({ asksLines: 21 })).toEqual([])
  expect(damaged({ asksLines: '6' })).toEqual([])
  expect(damaged({ asks: undefined })).toEqual([])
})

test('the expected number of lines is guessed from the label: one thing is 1, printed lines are 4', () => {
  for (const asks of ['the last line', 'the exit line', 'the number', 'the last line it printed', 'the serial number', 'yes or no', 'Yes or no']) {
    expect([asks, guessAnswerLines(asks)]).toEqual([asks, 1])
  }
  for (const asks of ['the error lines', 'the last 10 lines it printed', 'what it printed', 'what it printed, without UUIDs', 'the output', 'its Output']) {
    expect([asks, guessAnswerLines(asks)]).toEqual([asks, 4])
  }
  // Anything else keeps the height the box had before: two lines.
  for (const asks of ['what the new window says', 'which drives it lists and how full they are']) {
    expect([asks, guessAnswerLines(asks)]).toEqual([asks, 2])
  }
})

// When the orchestrator ran the line itself and kept what it printed, that
// output is the answer, and the user is not asked to type it again.
test('a step that asks needs no typed answer once the output of its run is kept', () => {
  const start = opened({ project: 'alpha', title: 'Run it', steps: [{ text: 'Run the tests.', command: 'npm test', asks: 'the last line it printed' }, { text: 'Next.' }] })
  const ran: Checklist[] = start.map(list => ({
    ...list,
    steps: list.steps.map((step, at) => (at === 0 ? { ...step, result: { exitCode: null, tail: ['12 passed'], at: NOW } } : step)),
  }))

  const done = pageStep(ran, { checklist: 'c1', step: 1, action: 'done' }, NOW)
  if ('error' in done) throw new Error(done.error)
  expect(states(done.held)).toEqual(['done', 'current'])
  expect(done.answer).toBe('')
})

// A run whose result shows somewhere the orchestrator cannot read (a new
// administrator window) leaves the answer to the user.
test('a run reported with keepAsks still needs a typed answer; one without it does not', () => {
  const start = opened({ project: 'alpha', title: 'Run it', steps: [{ text: 'Run the setup.', command: 'npm run setup', asks: 'what the new window says' }, { text: 'Next.' }] })
  const tail = ['Windows asks for administrator rights now; the result shows in the new window.']

  const kept = runResult(start, 'c1', 1, { exitCode: null, tail, keepAsks: true }, NOW)
  expect(kept[0]?.steps[0]).toMatchObject({ keepAsks: true, result: { tail } })
  expect(pageStep(kept, { checklist: 'c1', step: 1, action: 'done' }, NOW)).toEqual({ error: NEEDS_ANSWER })
  expect(pageStep(kept, { checklist: 'c1', step: 1, action: 'done', answer: '  ' }, NOW)).toEqual({ error: NEEDS_ANSWER })
  const answered = pageStep(kept, { checklist: 'c1', step: 1, action: 'done', answer: 'All set.' }, NOW)
  if ('error' in answered) throw new Error(answered.error)
  expect(states(answered.held)).toEqual(['done', 'current'])
  expect(answered.answer).toBe('All set.')
  // The flag survives a restart; a damaged one takes its list with it.
  expect(restoreChecklists(kept, null, 1).held[0]?.steps[0]?.keepAsks).toBe(true)
  const damaged = (keepAsks: unknown) =>
    restoreChecklists(kept.map(list => ({ ...list, steps: list.steps.map((step, at) => (at === 0 ? { ...step, keepAsks } : step)) })), null, 1).held
  expect(damaged('yes')).toEqual([])
  expect(damaged(false)).toEqual([])

  // Without the flag the output is the answer, as before.
  const plain = runResult(start, 'c1', 1, { exitCode: null, tail: ['12 passed'] }, NOW)
  expect(plain[0]?.steps[0]?.keepAsks).toBe(undefined)
  const done = pageStep(plain, { checklist: 'c1', step: 1, action: 'done' }, NOW)
  if ('error' in done) throw new Error(done.error)
  expect(states(done.held)).toEqual(['done', 'current'])
  // A later run reported without the flag takes it away.
  const again = runResult(kept, 'c1', 1, { exitCode: null, tail: ['12 passed'] }, NOW + 5)
  expect(again[0]?.steps[0]?.keepAsks).toBe(undefined)
})

test('a step that asks is done only with an answer, which is kept on the step with its line breaks', () => {
  const start = opened({ project: 'alpha', title: 'Run it', steps: [{ text: 'Run the tests.', command: 'npm test', asks: 'the last line it printed' }, { text: 'Next.' }] })
  const done = (answer?: unknown) =>
    pageStep(start, { checklist: 'c1', step: 1, action: 'done', ...(answer === undefined ? {} : { answer }) }, NOW)

  // No answer, a blank one, or no text: refused, and the step stays in front.
  for (const answer of [undefined, '', '  \n ', 7]) {
    expect(done(answer)).toEqual({ error: NEEDS_ANSWER })
  }
  // Blank lines and spaces around it go, line breaks within it stay (as \n).
  const answered = done('\n  12 passed,\r\n 0 failed‮\r\n\n\tdone in 3s  \n\n')
  if ('error' in answered) throw new Error(answered.error)
  expect(states(answered.held)).toEqual(['done', 'current'])
  expect(answered.held[0]?.steps[0]?.answer).toBe('12 passed,\n 0 failed\n\n\tdone in 3s')
  expect(answered.answer).toBe('12 passed,\n 0 failed\n\n\tdone in 3s')
  expect(answered.said).toBe('Step 1 of 2 done: Run the tests.')
  // Forty lines of terminal output fit; a longer answer is cut at 4,000 characters.
  const forty = Array.from({ length: 40 }, (_, at) => `${String(at + 1).padStart(2, '0')} ${'x'.repeat(90)}`).join('\n')
  expect(done(forty)).toMatchObject({ answer: forty })
  const long = done('y'.repeat(4500))
  expect('held' in long && long.held[0]?.steps[0]?.answer?.length).toBe(4000)
  // Skip and "did not work" need no answer and keep none.
  const skipped = pageStep(start, { checklist: 'c1', step: 1, action: 'skip', answer: 'x' }, NOW)
  expect('held' in skipped && skipped.held[0]?.steps[0]).toMatchObject({ state: 'skipped' })
  expect('held' in skipped && skipped.held[0]?.steps[0]?.answer).toBe(undefined)
  const failed = pageStep(start, { checklist: 'c1', step: 1, action: 'failed' }, NOW)
  expect('held' in failed && failed.held[0]?.steps[0]?.state).toBe('failed')
  // A step that asks for nothing takes Done as before and keeps no answer.
  const other = opened()
  const plain = pageStep(other, { checklist: 'c1', step: 1, action: 'done', answer: 'unasked' }, NOW)
  expect('held' in plain && plain.held[0]?.steps[0]?.answer).toBe(undefined)
  expect('held' in plain && plain.answer).toBe('')
  // The answer survives a restart; a damaged one takes its list with it.
  expect(restoreChecklists(answered.held, null, 1).held[0]?.steps[0]?.answer).toBe('12 passed,\n 0 failed\n\n\tdone in 3s')
  const damaged = (answer: unknown) =>
    restoreChecklists(answered.held.map(list => ({ ...list, steps: list.steps.map(step => ({ ...step, answer })) })), null, 1).held
  expect(damaged('a\rb')).toEqual([])
  expect(damaged('x'.repeat(4001))).toEqual([])
  expect(damaged(7)).toEqual([])
  expect(damaged('a\nb').length).toBe(1)
  expect(damaged('x'.repeat(4000)).length).toBe(1)
})

const INPUT = {
  project: 'alpha',
  title: 'Check the stick',
  steps: [
    { text: 'Plug the stick in.' },
    { text: 'List the folder.', command: 'Get-ChildItem E:\\' },
    { text: 'Does the folder show three files?', check: true },
    { text: 'Wipe the test folder.', command: 'Remove-Item E:\\test -Recurse', cannotUndo: true },
  ],
}

test('a step the user says did not work stays in front, marked, with what they wrote', () => {
  const start = opened()
  const failed = pageStep(start, { checklist: 'c1', step: 1, action: 'failed', note: '  The stick does\nnot show up.  ' }, NOW)
  if ('error' in failed) throw new Error(failed.error)

  expect(states(failed.held)).toEqual(['failed', 'waiting', 'waiting', 'waiting'])
  expect(failed.held[0] && activeIndex(failed.held[0])).toBe(0)
  expect(failed.held[0]?.steps[0]?.userNote).toBe('The stick does not show up.')
  expect(failed.said).toBe('Step 1 of 4 did not work: Plug the stick in.')
  // It can be tried again and then marked done; what was written stays as a record.
  const done = pageStep(failed.held, { checklist: 'c1', step: 1, action: 'done' }, NOW)
  if ('error' in done) throw new Error(done.error)
  expect(states(done.held)).toEqual(['done', 'current', 'waiting', 'waiting'])
  expect(done.held[0]?.steps[0]?.userNote).toBe('The stick does not show up.')
  // Without a word it is marked all the same; a long text is cut.
  const bare = pageStep(start, { checklist: 'c1', step: 1, action: 'failed' }, NOW)
  expect('held' in bare && bare.held[0]?.steps[0]?.userNote).toBe(undefined)
  // A second "did not work" without a word takes the older words away: they
  // are not what the user says now.
  const again = pageStep(failed.held, { checklist: 'c1', step: 1, action: 'failed' }, NOW)
  expect('held' in again && again.held[0]?.steps[0]).toMatchObject({ state: 'failed' })
  expect('held' in again && again.held[0]?.steps[0]?.userNote).toBe(undefined)
  // Only the step in front takes it, and words belong to "did not work" only.
  expect('error' in pageStep(start, { checklist: 'c1', step: 2, action: 'failed', note: 'x' }, NOW)).toBe(true)
  const fine = pageStep(start, { checklist: 'c1', step: 1, action: 'done', note: 'not a failure' }, NOW)
  expect('held' in fine && fine.held[0]?.steps[0]?.userNote).toBe(undefined)
  // Characters that hide or turn text around are taken out.
  const hidden = pageStep(start, { checklist: 'c1', step: 1, action: 'failed', note: 'It‮ said\u0085 no​.' }, NOW)
  expect('held' in hidden && hidden.held[0]?.steps[0]?.userNote).toBe('It said no.')
  // What the store hands back is checked: a text only, and not a longer one.
  const stored = (userNote: unknown) =>
    restoreChecklists(failed.held.map(list => ({ ...list, steps: list.steps.map(step => ({ ...step, userNote })) })), null, 1).held
  expect(stored(7)).toEqual([])
  expect(stored('x'.repeat(501))).toEqual([])
  expect(stored('x'.repeat(500)).length).toBe(1)
  const long = pageStep(start, { checklist: 'c1', step: 1, action: 'failed', note: 'x'.repeat(900) }, NOW)
  expect('held' in long && long.held[0]?.steps[0]?.userNote?.length).toBe(500)
  // It survives a restart; one with a line break in it takes its list along.
  expect(restoreChecklists(failed.held, null, 1).held[0]?.steps[0]?.userNote).toBe('The stick does not show up.')
  const damaged = failed.held.map(list => ({ ...list, steps: list.steps.map(step => ({ ...step, userNote: 'a\nb' })) }))
  expect(restoreChecklists(damaged, null, 1).held).toEqual([])
})

const opened = (input: Record<string, unknown> = INPUT, held: Checklist[] = []): Checklist[] => {
  const done = openChecklist(input, held, REPOS, NOW, `c${held.length + 1}`)
  if ('error' in done) throw new Error(done.error)

  return done.held
}
const states = (held: Checklist[], id = 'c1') =>
  held.find(one => one.id === id)?.steps.map(step => step.state)
const print = (held: Checklist[], step: number) =>
  fingerprintOf('c1', step, held[0]?.steps[step - 1]?.command ?? '')

test('a checklist has a title, a project and its steps, the first one current', () => {
  const [list] = opened()

  expect(list).toMatchObject({ id: 'c1', project: 'alpha', title: 'Check the stick', postedAt: NOW, closedAt: null })
  expect(list?.steps.map(step => [step.kind, step.state])).toEqual([
    ['do', 'current'],
    ['command', 'waiting'],
    ['check', 'waiting'],
    ['command', 'waiting'],
  ])
  expect(list?.steps[1]?.command).toBe('Get-ChildItem E:\\')
  expect(list?.steps[3]?.cannotUndo).toBe(true)
  expect(list && activeIndex(list)).toBe(0)
})

test('a checklist is refused without a known project, a title, or 1 to 20 steps with a text', () => {
  const refused = (part: Record<string, unknown>) =>
    'error' in openChecklist({ ...INPUT, ...part }, [], REPOS, NOW, 'c1')

  expect(refused({ project: 'gamma' })).toBe(true)
  expect(refused({ project: undefined })).toBe(true)
  expect(refused({ title: '  ' })).toBe(true)
  expect(refused({ steps: [] })).toBe(true)
  expect(refused({ steps: 'one' })).toBe(true)
  expect(refused({ steps: Array.from({ length: 21 }, () => ({ text: 'x' })) })).toBe(true)
  expect(refused({ steps: [{ text: '' }] })).toBe(true)
  expect(refused({ steps: [{ command: 'dir' }] })).toBe(true)
  expect(refused({ steps: ['plain text'] })).toBe(true)
  expect(refused({})).toBe(false)
})

test('a command is one line of plain characters, at most 500 long, or the checklist is refused', () => {
  const refused = (command: unknown, more: Record<string, unknown> = {}) =>
    openChecklist({ ...INPUT, steps: [{ text: 'Run it.', command, ...more }] }, [], REPOS, NOW, 'c1')

  expect('error' in refused('git status\nRemove-Item x')).toBe(true)
  expect('error' in refused('git status\r')).toBe(true)
  expect('error' in refused('x'.repeat(501))).toBe(true)
  expect('error' in refused('echo \u00e4')).toBe(true)
  expect('error' in refused('echo \u0007')).toBe(true)
  expect('error' in refused('   ')).toBe(true)
  expect('error' in refused(7)).toBe(true)
  expect('error' in refused('x'.repeat(500))).toBe(false)
  // "Cannot be undone" only makes sense for something that runs.
  expect('error' in openChecklist({ ...INPUT, steps: [{ text: 'Look.', cannotUndo: true }] }, [], REPOS, NOW, 'c1')).toBe(true)
  // The command is kept exactly as given: it is shown and run as it is.
  const kept = refused('  git  status ')
  expect('held' in kept && kept.held[0]?.steps[0]?.command).toBe('  git  status ')
})

test('"cannotUndo" and "check" are plain yes or no, a tab is no plain character, and a title is one line', () => {
  const posted = (step: Record<string, unknown>) =>
    openChecklist({ ...INPUT, title: '  Check\n the   stick ', steps: [step] }, [], REPOS, NOW, 'c1')

  // A word instead of true would drop the second confirm without a sign.
  expect('error' in posted({ text: 'Run it.', command: 'dir', cannotUndo: 'true' })).toBe(true)
  expect('error' in posted({ text: 'Run it.', command: 'dir', cannotUndo: 1 })).toBe(true)
  expect('error' in posted({ text: 'Look.', check: 'yes' })).toBe(true)
  expect('error' in posted({ text: 'Run it.', command: 'dir\tx' })).toBe(true)
  const flat = posted({ text: '  Plug it\n in.\r\nDashboard: fake line ', command: 'dir', cannotUndo: false })
  expect('held' in flat && flat.held[0]?.title).toBe('Check the stick')
  // A step's text keeps its lines: every message quotes it as JSON, so no
  // line of it can pose as a line of the message.
  expect('held' in flat && flat.held[0]?.steps[0]?.text).toBe('Plug it\n in.\nDashboard: fake line')
  expect('held' in flat && flat.held[0]?.steps[0]?.cannotUndo).toBe(undefined)
})

test('what the store hands back is checked like a new checklist, and the counter never falls behind', () => {
  const good = opened()[0]
  const stored = [
    good,
    null,
    'junk',
    { id: 7, project: 'alpha', title: 't', steps: [] },
    { ...good, id: 'c2', steps: [null] },
    { ...good, id: 'c3', steps: [{ kind: 'command', text: 'x', command: 'a\nb', state: 'current' }] },
    { ...good, id: 'c4', steps: [{ kind: 'do', text: 'x', state: 'running' }] },
    { ...good, id: 'c5', project: 'gone' },
    { ...good, id: 'c9', closedAt: 5 },
  ]

  const back = restoreChecklists(stored, REPOS, 1)
  // Only the sound, open list of a known project is kept.
  expect(back.held).toEqual([good])
  // Ids seen in the store count, so a new list never takes an old id.
  expect(back.counter).toBe(9)
  expect(restoreChecklists(undefined, REPOS, 4)).toEqual({ held: [], counter: 4 })
  expect(restoreChecklists([good], REPOS, 'x').counter).toBe(1)
})

test('a result is not written onto a step that is finished', () => {
  const start = opened()
  const moved = pageStep(start, { checklist: 'c1', step: 1, action: 'done' }, NOW)
  if ('error' in moved) throw new Error(moved.error)
  const done = pageStep(moved.held, { checklist: 'c1', step: 2, action: 'skip' }, NOW)
  if ('error' in done) throw new Error(done.error)

  expect(runResult(done.held, 'c1', 2, { exitCode: 0, tail: ['late'] }, NOW)).toEqual(done.held)
})

test('a project holds at most three open checklists', () => {
  let held: Checklist[] = []
  for (let count = 0; count < 3; count += 1) held = opened(INPUT, held)

  expect('error' in openChecklist(INPUT, held, REPOS, NOW, 'c4')).toBe(true)
  expect('error' in openChecklist({ ...INPUT, project: 'beta' }, held, REPOS, NOW, 'c4')).toBe(false)
})

test('Done and Skip move on to the next step, and only the current step takes them', () => {
  const start = opened()
  const first = pageStep(start, { checklist: 'c1', step: 1, action: 'done' }, NOW + 1)
  if ('error' in first) throw new Error(first.error)
  const second = pageStep(first.held, { checklist: 'c1', step: 2, action: 'skip' }, NOW + 2)
  if ('error' in second) throw new Error(second.error)

  expect(states(first.held)).toEqual(['done', 'current', 'waiting', 'waiting'])
  expect(states(second.held)).toEqual(['done', 'skipped', 'current', 'waiting'])
  expect(first.said).toBe('Step 1 of 4 done: Plug the stick in.')
  expect(second.said).toBe('Step 2 of 4 skipped: List the folder.')
  // A click from an old page, for a step that is no longer the current one.
  expect('error' in pageStep(second.held, { checklist: 'c1', step: 1, action: 'done' }, NOW)).toBe(true)
  expect('error' in pageStep(second.held, { checklist: 'c1', step: 4, action: 'done' }, NOW)).toBe(true)
  expect('error' in pageStep(second.held, { checklist: 'c9', step: 3, action: 'done' }, NOW)).toBe(true)
  expect('error' in pageStep(second.held, { checklist: 'c1', step: 3, action: 'undo' }, NOW)).toBe(true)
})

test('the last step closes the checklist', () => {
  let held = opened({ ...INPUT, steps: [{ text: 'One.' }, { text: 'Two.' }] })
  for (const step of [1, 2]) {
    const next = pageStep(held, { checklist: 'c1', step, action: 'done' }, NOW + step)
    if ('error' in next) throw new Error(next.error)
    held = next.held
  }

  expect(held[0]?.closedAt).toBe(NOW + 2)
  expect(held[0] && activeIndex(held[0])).toBe(-1)
  expect('error' in pageStep(held, { checklist: 'c1', step: 2, action: 'done' }, NOW)).toBe(true)
})

test('a command runs only for the current step, with the fingerprint the page was shown', () => {
  const start = opened()
  const moved = pageStep(start, { checklist: 'c1', step: 1, action: 'done' }, NOW)
  if ('error' in moved) throw new Error(moved.error)
  const held = moved.held
  const check = (part: Record<string, unknown>, running = new Set<string>()) =>
    runCheck(held, { checklist: 'c1', step: 2, fingerprint: print(held, 2), ...part }, running)

  expect(check({})).toEqual({ command: 'Get-ChildItem E:\\', title: 'Check the stick: step 2', key: 'c1:2' })
  // Not the current step, not a command, unknown, a changed card, a second click.
  expect('error' in check({ step: 4, fingerprint: print(held, 4) })).toBe(true)
  expect('error' in check({ step: 1, fingerprint: print(held, 1) })).toBe(true)
  expect('error' in check({ step: 3, fingerprint: print(held, 3) })).toBe(true)
  expect('error' in check({ checklist: 'c9' })).toBe(true)
  expect('error' in check({ step: 0 })).toBe(true)
  expect('error' in check({ fingerprint: 'something else' })).toBe(true)
  expect('error' in check({ fingerprint: undefined })).toBe(true)
  expect(check({}, new Set(['c1:2']))).toEqual({ error: 'That command is already running.' })
})

test('a Run click from a page that has not caught up is marked late; one that needs the user is not', () => {
  const start = opened()
  const moved = pageStep(start, { checklist: 'c1', step: 1, action: 'done' }, NOW)
  if ('error' in moved) throw new Error(moved.error)
  const held = moved.held
  const check = (part: Record<string, unknown>) =>
    runCheck(held, { checklist: 'c1', step: 2, fingerprint: print(held, 2), ...part }, new Set())

  // Gone, or no longer the step in front: nothing for the user to do.
  expect(check({ checklist: 'c9' })).toEqual({ error: 'That checklist is no longer open.', isLate: true })
  expect(check({ step: 1, fingerprint: print(held, 1) })).toEqual({ error: 'That step is not the current one any more.', isLate: true })
  // A changed command, or one already running: said.
  expect('isLate' in check({ fingerprint: 'something else' })).toBe(false)
  expect('isLate' in runCheck(held, { checklist: 'c1', step: 2, fingerprint: print(held, 2) }, new Set(['c1:2']))).toBe(false)
})

test('the fingerprint changes with the checklist, the step and the command', () => {
  const base = fingerprintOf('c1', 2, 'git status')

  expect(fingerprintOf('c1', 2, 'git status')).toBe(base)
  expect(fingerprintOf('c2', 2, 'git status')).not.toBe(base)
  expect(fingerprintOf('c1', 3, 'git status')).not.toBe(base)
  expect(fingerprintOf('c1', 2, 'git status ')).not.toBe(base)
})

test('a step marked "cannot be undone" runs only after the second confirm', () => {
  let held = opened()
  for (const step of [1, 2, 3]) {
    const next = pageStep(held, { checklist: 'c1', step, action: 'done' }, NOW)
    if ('error' in next) throw new Error(next.error)
    held = next.held
  }
  const click = { checklist: 'c1', step: 4, fingerprint: print(held, 4) }

  expect(runCheck(held, click, new Set())).toEqual({
    error: 'This step cannot be undone: confirm it a second time on the page.',
  })
  expect('command' in runCheck(held, { ...click, confirmed: true }, new Set())).toBe(true)
})

test('a result lands on the step: 0 finishes it, another code fails it, no code leaves it to the user', () => {
  const start = opened()
  const moved = pageStep(start, { checklist: 'c1', step: 1, action: 'done' }, NOW)
  if ('error' in moved) throw new Error(moved.error)
  const lines = Array.from({ length: 30 }, (_, index) => `line ${index + 1} ${'x'.repeat(400)}`)

  const good = runResult(moved.held, 'c1', 2, { exitCode: 0, tail: lines }, NOW + 5)
  const bad = runResult(moved.held, 'c1', 2, { exitCode: 3, tail: ['boom'] }, NOW + 5)
  const open = runResult(moved.held, 'c1', 2, { exitCode: null, tail: ['typed'] }, NOW + 5)

  expect(states(good)).toEqual(['done', 'done', 'current', 'waiting'])
  expect(good[0]?.steps[1]?.result).toMatchObject({ exitCode: 0, at: NOW + 5 })
  // The last 20 lines, each cut at 300 characters.
  expect(good[0]?.steps[1]?.result?.tail.length).toBe(20)
  expect(good[0]?.steps[1]?.result?.tail[19]?.length).toBe(300)
  expect(good[0]?.steps[1]?.result?.tail[0]?.startsWith('line 11 ')).toBe(true)
  // A failed step stays the one in front of the user; nothing after it starts.
  expect(states(bad)).toEqual(['done', 'failed', 'waiting', 'waiting'])
  expect(bad[0] && activeIndex(bad[0])).toBe(1)
  expect(states(open)).toEqual(['done', 'current', 'waiting', 'waiting'])
  expect(open[0]?.steps[1]?.result?.exitCode).toBe(null)
  // A result for a step that is gone changes nothing.
  expect(runResult(moved.held, 'c9', 2, { exitCode: 0, tail: [] }, NOW)).toEqual(moved.held)
})

test('a failed command can be run again, marked done by hand or skipped', () => {
  const start = opened()
  const moved = pageStep(start, { checklist: 'c1', step: 1, action: 'done' }, NOW)
  if ('error' in moved) throw new Error(moved.error)
  const failed = runResult(moved.held, 'c1', 2, { exitCode: 1, tail: [] }, NOW)

  expect('command' in runCheck(failed, { checklist: 'c1', step: 2, fingerprint: print(failed, 2) }, new Set())).toBe(true)
  const byHand = pageStep(failed, { checklist: 'c1', step: 2, action: 'done' }, NOW)
  expect('held' in byHand && states(byHand.held)).toEqual(['done', 'done', 'current', 'waiting'])
})

test('the orchestrator can set the state and a note of a step, and the current step follows', () => {
  const start = opened()
  const noted = updateStep({ id: 'c1', step: 1, note: `  The stick is E:.\n${'y'.repeat(200)}` }, start, NOW)
  if ('error' in noted) throw new Error(noted.error)
  const jumped = updateStep({ id: 'c1', step: 2, state: 'done' }, noted.held, NOW)
  if ('error' in jumped) throw new Error(jumped.error)
  const first = updateStep({ id: 'c1', step: 1, state: 'done' }, jumped.held, NOW)
  if ('error' in first) throw new Error(first.error)

  expect(noted.held[0]?.steps[0]?.note).toBe(`The stick is E:. ${'y'.repeat(200)}`)
  // Step 2 is done ahead of its turn; step 1 is still the one in front.
  expect(states(jumped.held)).toEqual(['current', 'done', 'waiting', 'waiting'])
  expect(states(first.held)).toEqual(['done', 'done', 'current', 'waiting'])
  expect(first.answer).toBe('Recorded: step 1 of "Check the stick" is done.')
  expect('error' in updateStep({ id: 'c1', step: 9, state: 'done' }, start, NOW)).toBe(true)
  expect('error' in updateStep({ id: 'c1', step: 1, state: 'running' }, start, NOW)).toBe(true)
  expect('error' in updateStep({ id: 'c1', step: 1 }, start, NOW)).toBe(true)
  expect('error' in updateStep({ id: 'c9', step: 1, state: 'done' }, start, NOW)).toBe(true)
})

test('closing takes a checklist away, and an unknown one is refused', () => {
  const held = opened(INPUT, opened())
  const closed = closeChecklist('c1', held)

  expect('held' in closed && closed.held.map(one => one.id)).toEqual(['c2'])
  expect('error' in closeChecklist('c9', held)).toBe(true)
})

// Lists in order: a chain posted at once, or one list after another.
const SHORT = (title: string, project = 'alpha') => ({
  project,
  title,
  steps: [{ text: `${title}: first.` }, { text: `${title}: second.` }],
})
const chained = (
  lists: Record<string, unknown>[] = [SHORT('Disk ready', 'beta'), { ...SHORT('Folders'), gate: true }, SHORT('Shares')],
  held: Checklist[] = [],
): Checklist[] => {
  const done = postChain({ chain: 'Server setup', lists }, held, REPOS, NOW, index => `c${held.length + index + 1}`, 'q1')
  if ('error' in done) throw new Error(done.error)

  return done.held
}
const finish = (held: Checklist[], id: string): Checklist[] => {
  let now = held
  for (const step of now.find(one => one.id === id)?.steps ?? []) {
    void step
    const list = now.find(one => one.id === id)
    if (list === undefined) break
    const moved = pageStep(now, { checklist: id, step: activeIndex(list) + 1, action: 'done' }, NOW)
    if ('error' in moved) throw new Error(moved.error)
    now = moved.held
  }

  return now
}
const LATER = NOW + 60_000

test('a chain opens its lists one after another, across projects, and only the first can be worked', () => {
  const held = chained()

  expect(held.map(one => [one.id, one.project, one.after, one.chain?.place, one.gate])).toEqual([
    ['c1', 'beta', undefined, 1, undefined],
    ['c2', 'alpha', 'c1', 2, true],
    ['c3', 'alpha', 'c2', 3, undefined],
  ])
  expect(held.every(one => one.chain?.id === 'q1' && one.chain.title === 'Server setup')).toBe(true)
  // A click or a run on a list that waits is refused, also from a stale page.
  expect(pageStep(held, { checklist: 'c2', step: 1, action: 'done' }, NOW)).toEqual({
    error: 'That list waits for list 1 and cannot be worked yet.',
  })
  expect(pageStep(held, { checklist: 'c2', step: 1, action: 'skip' }, NOW)).toMatchObject({ error: expect.any(String) })
  const run = chained([SHORT('First'), { project: 'alpha', title: 'Second', steps: [{ text: 'x', command: 'ls' }] }])
  expect(runCheck(run, { checklist: 'c2', step: 1, fingerprint: fingerprintOf('c2', 1, 'ls') }, new Set())).toEqual({
    error: 'That list waits for list 1 and cannot be worked yet.',
    isLate: true,
  })
  // The orchestrator may put a note on a step of a waiting list, but not move it.
  expect('held' in updateStep({ id: 'c2', step: 1, note: 'Have the cable ready.' }, held, NOW)).toBe(true)
  expect(updateStep({ id: 'c2', step: 1, state: 'done' }, held, NOW)).toEqual({
    error: 'Checklist c2 waits for list 1: only a note can be put on its steps until it opens.',
  })
})

test('a finished list opens the next one, and the end is remembered', () => {
  const finished = finish(chained(), 'c1')
  const moved = advance(finished, [], LATER)

  expect(moved.held.map(one => [one.id, one.after, one.openedAt])).toEqual([
    ['c2', undefined, LATER],
    ['c3', 'c2', undefined],
  ])
  expect(moved.opened.map(one => [one.list.id, one.after])).toEqual([['c2', 'c1']])
  expect(moved.finished.map(one => one.id)).toEqual(['c1'])
  expect(moved.ends).toEqual([
    {
      id: 'c1',
      project: 'beta',
      title: 'Disk ready',
      how: 'finished',
      at: LATER,
      chain: { id: 'q1', title: 'Server setup', place: 1 },
      steps: expect.any(Array),
    },
  ])
  // Nothing changed: nothing opens, nothing ends.
  const again = advance(moved.held, moved.ends, LATER)
  expect([again.opened, again.finished, again.ends]).toEqual([[], [], moved.ends])
})

test('a failed step keeps the next list waiting, and says why', () => {
  const held = chained()
  const failed = pageStep(held, { checklist: 'c1', step: 1, action: 'failed' }, NOW)
  if ('error' in failed) throw new Error(failed.error)
  const c2 = failed.held.find(one => one.id === 'c2')
  if (c2 === undefined) throw new Error('no c2')
  const wait = waitOf(c2, failed.held, [])

  expect(wait).toEqual({ after: 'c1', why: 'failed', before: { id: 'c1', project: 'beta', title: 'Disk ready', place: 1 } })
  expect(waitWords(c2, wait)).toBe('Waits for list 1 (a step did not work)')
  expect(advance(failed.held, [], NOW).opened).toEqual([])
})

test('after a gate the chain waits for the orchestrator, and go opens the next list', () => {
  const first = advance(finish(chained(), 'c1'), [], NOW)
  const gated = advance(finish(first.held, 'c2'), first.ends, LATER)
  const c3 = gated.held.find(one => one.id === 'c3')
  if (c3 === undefined) throw new Error('no c3')

  expect(gated.opened).toEqual([])
  expect(gated.ends.at(-1)).toMatchObject({ id: 'c2', how: 'finished', gate: true })
  expect(waitWords(c3, waitOf(c3, gated.held, gated.ends))).toBe('Waits for the orchestrator to check list 2')

  const gone = goList('c3', gated.held, gated.ends, LATER)
  expect('held' in gone && gone.held.map(one => [one.id, one.after, one.openedAt])).toEqual([['c3', undefined, LATER]])
  // go opens only a list that stands: not one that does not wait, nor one
  // whose list before it is still open and opens it by itself.
  expect(goList('c1', chained(), [], NOW)).toEqual({ error: 'Checklist c1 does not wait.' })
  expect(goList('c2', chained(), [], NOW)).toEqual({
    error: 'Checklist c2 waits for c1, which is still open: it opens by itself when c1 is finished.',
  })
  expect(goList('c9', chained(), [], NOW)).toEqual({ error: 'No open checklist "c9".' })
})

test('a list closed before it is finished leaves the chain standing until go', () => {
  const held = chained()
  const closed = closeChecklist('c1', held)
  if ('error' in closed) throw new Error(closed.error)
  const ends = endList([], held[0] as Checklist, 'closed', NOW)
  const moved = advance(closed.held, ends, NOW)
  const c2 = moved.held.find(one => one.id === 'c2')
  if (c2 === undefined) throw new Error('no c2')

  expect(moved.opened).toEqual([])
  expect(waitWords(c2, waitOf(c2, moved.held, moved.ends))).toBe('Waits: list 1 was closed before it was finished')
  expect('held' in goList('c2', moved.held, moved.ends, NOW)).toBe(true)
})

test('a list whose list before it is unknown stands, says so, and never opens by itself', () => {
  const [lone] = opened()
  const waiting = { ...(lone as Checklist), id: 'c5', after: 'c4' }
  const moved = advance([waiting], [], NOW)

  expect(moved.opened).toEqual([])
  expect(waitWords(waiting, waitOf(waiting, moved.held, []))).toBe('Waits for c4, which the dashboard no longer knows')
  expect('held' in goList('c5', moved.held, [], NOW)).toBe(true)
})

test('a chain is checked whole before anything is posted', () => {
  const post = (input: Record<string, unknown>, held: Checklist[] = []) =>
    postChain(input, held, REPOS, NOW, index => `c${index + 1}`, 'q1')
  const two = [SHORT('One'), SHORT('Two')]

  expect(post({ chain: 'Ab', lists: two })).toEqual({ error: 'A chain has a title of 3 to 80 characters on one line.' })
  expect(post({ chain: 'a\nb c', lists: two })).toMatchObject({ error: expect.any(String) })
  expect(post({ chain: 'x'.repeat(81), lists: two })).toMatchObject({ error: expect.any(String) })
  expect(post({ chain: 'Today', lists: [SHORT('One')] })).toEqual({ error: 'A chain has 2 to 8 lists, in order.' })
  expect(post({ chain: 'Today', lists: Array.from({ length: 9 }, (_, i) => SHORT(`L${i}`)) })).toMatchObject({
    error: 'A chain has 2 to 8 lists, in order.',
  })
  // One bad list refuses the whole chain, and says which.
  expect(post({ chain: 'Today', lists: [SHORT('One'), { project: 'alpha', title: 'Two', steps: [] }] })).toEqual({
    error: 'List 2: A checklist has 1 to 20 steps.',
  })
  expect(post({ chain: 'Today', lists: [SHORT('One'), { ...SHORT('Two'), gate: 'yes' }] })).toEqual({
    error: 'List 2: "gate" is true or false.',
  })
  expect(post({ chain: 'Today', lists: [SHORT('One'), { ...SHORT('Two'), after: 'c1' }] })).toEqual({
    error: 'List 2: a list in a chain waits for the one before it; it takes no "after".',
  })
  // The first list is worked at once, so it counts against its project's three.
  const full = opened(INPUT, opened(INPUT, opened()))
  expect(post({ chain: 'Today', lists: two }, full)).toEqual({
    error: 'alpha already has 3 open checklists. Close one first.',
  })
  // Lists that wait do not count against the three; they count against 20 in all.
  expect('held' in post({ chain: 'Today', lists: [SHORT('One', 'beta'), SHORT('Two')] }, full)).toBe(true)
  const many = Array.from({ length: 20 }, (_, i) => ({ ...(full[0] as Checklist), id: `w${i}`, after: 'c1' }))
  expect(post({ chain: 'Today', lists: [SHORT('One', 'beta'), SHORT('Two')] }, [...full, ...many])).toEqual({
    error: 'At most 20 lists may wait at once. Close some first.',
  })
})

test('after puts a list behind an open one, of any project, at the end of its chain', () => {
  const [lone] = opened(SHORT('Disk ready', 'beta'))
  const single = postAfter({ ...SHORT('Folders'), after: 'c1' }, [lone as Checklist], REPOS, NOW, 'c2', 'q1')
  if ('error' in single) throw new Error(single.error)

  // The list it waits for becomes the head of a new chain named after it.
  expect(single.isNewChain).toBe(true)
  expect(single.held.map(one => [one.id, one.after, one.chain])).toEqual([
    ['c1', undefined, { id: 'q1', title: 'Disk ready', place: 1 }],
    ['c2', 'c1', { id: 'q1', title: 'Disk ready', place: 2 }],
  ])
  // A list after one in a chain joins that chain's end.
  const chain = chained()
  const joined = postAfter({ ...SHORT('Extra'), after: 'c1' }, chain, REPOS, NOW, 'c4', 'q2')
  if ('error' in joined) throw new Error(joined.error)
  expect(joined.isNewChain).toBe(false)
  expect(joined.checklist).toMatchObject({ id: 'c4', after: 'c3', chain: { id: 'q1', place: 4 } })

  expect(postAfter({ ...SHORT('X'), after: 'c9' }, chain, REPOS, NOW, 'c4', 'q2')).toEqual({
    error: '"after" names an open checklist, such as c1; there is no open checklist "c9".',
  })
  // A chain holds at most 8 lists.
  const eight = chained(Array.from({ length: 8 }, (_, i) => SHORT(`L${i}`)))
  expect(postAfter({ ...SHORT('Ninth'), after: 'c1' }, eight, REPOS, NOW, 'c9', 'q2')).toEqual({
    error: 'A chain holds at most 8 lists.',
  })
})

test('stored lists with their order come back; a damaged order mark drops its list, and old lists are unchanged', () => {
  const held = chained()
  const back = restoreChecklists(JSON.parse(JSON.stringify(held)), null, 3)

  expect(back.held).toEqual(held)
  const bad = (change: Record<string, unknown>) =>
    restoreChecklists([{ ...(held[1] as Checklist), ...change }], null, 3).held
  expect(bad({ after: 7 })).toEqual([])
  expect(bad({ gate: false })).toEqual([])
  expect(bad({ chain: { id: 'q1', title: 'a\nb', place: 1 } })).toEqual([])
  expect(bad({ chain: { id: 'q1', title: 'Fine', place: 0 } })).toEqual([])
  expect(bad({ openedAt: 'then' })).toEqual([])
  // A list from before chains has none of the new fields, and is worked as before.
  const old = opened()
  expect(restoreChecklists(JSON.parse(JSON.stringify(old)), null, 1).held).toEqual(old)

  const ends: ListEnd[] = [{ id: 'c1', project: 'beta', title: 'Disk ready', how: 'finished', at: NOW, gate: true }]
  expect(restoreEnds([...ends, { id: 7 }, 'x', { ...ends[0], how: 'lost' }])).toEqual(ends)
  expect(restoreEnds(undefined)).toEqual([])
})

test('only the last 50 ends are kept', () => {
  const [list] = opened()
  let ends: ListEnd[] = []
  for (let index = 0; index < 55; index += 1) ends = endList(ends, { ...(list as Checklist), id: `c${index}` }, 'closed', NOW)

  expect(ends).toHaveLength(50)
  expect(ends[0]?.id).toBe('c5')
})

test('a saved list keeps every step field the tool accepts, "where" too', () => {
  const steps = [
    { text: 'Look at the light.', check: true, asks: 'yes or no', asksLines: 1 },
    { text: 'Fetch the tag.', command: 'git fetch --tags', where: 'on the server', cannotUndo: true, asks: 'what it printed', asksLines: 4 },
    { text: 'Plug it in.' },
  ]
  const [list] = opened({ project: 'alpha', title: 'Saved', steps })
  const saved = savedFormOf(list as Checklist)

  expect(saved).toEqual({ title: 'Saved', steps })
  // Posted again from the saved form, the steps are the same.
  const [again] = opened({ project: 'alpha', ...saved })
  expect(again?.steps).toEqual(list?.steps)
})

test('a chain named after a list with a short title survives a restart', () => {
  const [lone] = opened({ ...SHORT('OK'), title: 'OK' })
  const after = postAfter({ ...SHORT('Next'), after: 'c1' }, [lone as Checklist], REPOS, NOW, 'c2', 'q1')
  if ('error' in after) throw new Error(after.error)

  expect(after.checklist.chain?.title).toBe('OK')
  expect(restoreChecklists(JSON.parse(JSON.stringify(after.held)), null, 2).held).toEqual(after.held)
  const ends = endList([], after.held[0] as Checklist, 'finished', NOW)
  expect(restoreEnds(ends)).toEqual(ends)
})

// The step card: a text of several lines, and fixed places for a warning,
// the expected output and the time a step takes.
const STEP = (step: Record<string, unknown>) =>
  openChecklist({ project: 'alpha', title: 'Card', steps: [step] }, [], REPOS, NOW, 'c1')
const stepAt = (done: ReturnType<typeof STEP>) => ('held' in done ? done.held[0]?.steps[0] : undefined)

test('a step text keeps its lines and paragraphs, up to 1500 characters and 30 lines', () => {
  const text = '  Writes the image.  \r\n\r\n\r\n\r\n- The file: `a.img`\r\n- The card: **B**\u200b\n\nThen look.\n\n'

  // Windows line breaks, blanks at a line's end, hidden characters and runs
  // of empty lines go; one empty line between paragraphs stays.
  expect(stepAt(STEP({ text }))?.text).toBe('Writes the image.\n\n- The file: `a.img`\n- The card: **B**\n\nThen look.')
  expect(stepAt(STEP({ text: 'x'.repeat(1500) }))?.text.length).toBe(1500)
  expect(stepAt(STEP({ text: Array.from({ length: 30 }, () => 'line').join('\n') }))?.text.split('\n').length).toBe(30)
})

test('a step text of hidden characters only is no text', () => {
  expect(STEP({ text: '\u200b\u202e ' })).toEqual({ error: 'Every step needs a text.' })
})

test('a warning, an expected output or a time that is not text is refused as such', () => {
  expect(STEP({ text: 'Look.', warn: 7 })).toEqual({ error: '"warn" is a line of text.' })
  expect(STEP({ text: 'Look.', expect: true })).toEqual({ error: '"expect" is text.' })
  expect(STEP({ text: 'Look.', takes: 25 })).toEqual({ error: '"takes" is a line of text.' })
})

test('a step text over its limit is refused with the limit named, never cut', () => {
  expect(STEP({ text: 'x'.repeat(1501) })).toEqual({
    error: 'A step\'s text is at most 1500 characters and 30 lines; this one has 1501 characters and 1 line. Put a warning into "warn" and the expected output into "expect".',
  })
  expect(STEP({ text: Array.from({ length: 31 }, () => 'line').join('\n') })).toEqual({
    error: 'A step\'s text is at most 1500 characters and 30 lines; this one has 154 characters and 31 lines. Put a warning into "warn" and the expected output into "expect".',
  })
})

test('a step takes a warning, the expected output and how long it takes, each within its limit', () => {
  const step = stepAt(
    STEP({
      text: 'Write the image.',
      command: 'dd if=a.img of=/dev/sdx',
      where: 'on the board',
      warn: '  Finish before 18:00:\n the backup starts then. ',
      expect: 'A progress line, then\r\n`verify: ok`.\n',
      takes: ' about 25   minutes ',
    }),
  )

  // A warning and a time are one line; the expected output keeps its lines.
  expect(step).toMatchObject({
    warn: 'Finish before 18:00: the backup starts then.',
    expect: 'A progress line, then\n`verify: ok`.',
    takes: 'about 25 minutes',
  })
  const refusal = (field: string, value: unknown) => {
    const done = STEP({ text: 'Look.', [field]: value })
    return 'error' in done ? done.error : ''
  }
  expect(refusal('warn', 'x'.repeat(201))).toBe('"warn" is a warning or a deadline, at most 200 characters on one line; this one has 201.')
  expect(refusal('warn', '   ')).toBe('"warn" is a warning or a deadline, at most 200 characters on one line; this one has 0.')
  expect(refusal('expect', 'x'.repeat(401))).toBe(
    '"expect" is what the user should see, at most 400 characters and 8 lines; this one has 401 characters and 1 line.',
  )
  expect(refusal('expect', Array.from({ length: 9 }, () => 'ok').join('\n'))).toBe(
    '"expect" is what the user should see, at most 400 characters and 8 lines; this one has 26 characters and 9 lines.',
  )
  expect(refusal('takes', 'x'.repeat(41))).toBe('"takes" is how long the step takes, at most 40 characters on one line, such as "about 25 minutes"; this one has 41.')
  for (const field of ['warn', 'expect', 'takes']) expect(refusal(field, 7)).not.toBe('')
  expect(refusal('warn', 'x'.repeat(200))).toBe('')
  expect(refusal('expect', 'x'.repeat(400))).toBe('')
  expect(refusal('takes', 'x'.repeat(40))).toBe('')
  // A step without them carries none of them.
  expect(Object.keys(stepAt(STEP({ text: 'Look.' })) ?? {})).toEqual(['text', 'state', 'kind'])
})

test('the expected output belongs to a step that does something, not to a question', () => {
  expect(STEP({ text: 'Is the light green?', check: true, expect: 'A green light.' })).toEqual({
    error: '"expect" belongs to a step that does something; a check step asks its question in its text.',
  })
  expect(stepAt(STEP({ text: 'Is the light green?', check: true, warn: 'Do not unplug it.', takes: 'a minute' }))).toMatchObject({
    kind: 'check',
    warn: 'Do not unplug it.',
    takes: 'a minute',
  })
  expect(stepAt(STEP({ text: 'Plug it in.', expect: 'A green light.' }))).toMatchObject({ kind: 'do', expect: 'A green light.' })
})

test('a note from the orchestrator is one line of at most 300 characters, refused instead of cut', () => {
  const start = opened()

  expect(updateStep({ id: 'c1', step: 1, note: 'y'.repeat(301) }, start, NOW)).toEqual({
    error: 'A note is one line of at most 300 characters; this one has 301.',
  })
  const kept = updateStep({ id: 'c1', step: 1, note: 'y'.repeat(300) }, start, NOW)
  expect('held' in kept && kept.held[0]?.steps[0]?.note?.length).toBe(300)
})

test('stored steps with lines and the new fields come back; damaged ones take their list with them', () => {
  const done = STEP({ text: 'Two\n\nparagraphs.', command: 'ls', warn: 'Careful.', expect: 'A list\nof files.', takes: 'a minute' })
  if ('error' in done) throw new Error(done.error)
  const stored = JSON.parse(JSON.stringify(done.held)) as Checklist[]
  const withStep = (change: Record<string, unknown>) => [{ ...stored[0], steps: [{ ...stored[0]?.steps[0], ...change }] }]

  expect(restoreChecklists(stored, null, 1).held).toEqual(done.held)
  // A list stored by 1.0.3 (one line, no new fields) comes back unchanged.
  const old = opened()
  expect(restoreChecklists(JSON.parse(JSON.stringify(old)), null, 1).held).toEqual(old)
  for (const change of [
    { text: 'a\r\nb' },
    { text: 'x'.repeat(1501) },
    { text: Array.from({ length: 31 }, () => 'x').join('\n') },
    { warn: 'a\nb' },
    { warn: 'x'.repeat(201) },
    { warn: '' },
    { expect: 'x'.repeat(401) },
    { expect: Array.from({ length: 9 }, () => 'x').join('\n') },
    { takes: 'x'.repeat(41) },
    { takes: 7 },
  ]) {
    expect(restoreChecklists(withStep(change), null, 1).held).toEqual([])
  }
})

test('a saved list keeps the warning, the expected output and the time', () => {
  const steps = [{ text: 'Write it.\n\nThen wait.', command: 'dd if=a of=b', warn: 'Careful.', expect: 'A line\n`ok`', takes: 'a minute' }]
  const [list] = opened({ project: 'alpha', title: 'Saved', steps })

  expect(savedFormOf(list as Checklist)).toEqual({ title: 'Saved', steps })
})

// Previous at the first step reads back into the list before it in the
// chain: the newest ended list of each chain keeps its steps and answers.
const answered = (held: Checklist[], id: string): Checklist[] =>
  held.map(one =>
    one.id === id
      ? { ...one, steps: one.steps.map(step => ({ ...step, asks: 'what it printed', answer: `${step.text} ok` })) }
      : one,
  )
const keptOf = (ends: ListEnd[]) => ends.filter(one => one.steps !== undefined).map(one => one.id)

test('a list that ends in a chain keeps its steps and answers, and only the newest of each chain keeps them', () => {
  const first = advance(answered(finish(chained([SHORT('Disk ready', 'beta'), SHORT('Folders'), SHORT('Shares')]), 'c1'), 'c1'), [], NOW)
  const kept = first.ends.find(one => one.id === 'c1')

  expect(kept?.steps?.map(step => [step.text, step.state, step.answer])).toEqual([
    ['Disk ready: first.', 'done', 'Disk ready: first. ok'],
    ['Disk ready: second.', 'done', 'Disk ready: second. ok'],
  ])
  expect(kept?.steps?.every(step => step.result === undefined)).toBe(true)
  const second = advance(finish(first.held, 'c2'), first.ends, LATER)
  expect(keptOf(second.ends)).toEqual(['c2'])
  // The end of c1 itself stays: a list that waits still reads how it ended.
  expect(second.ends.map(one => one.id)).toEqual(['c1', 'c2'])
})

test('a kept step keeps the last 5 lines of its run, for the orchestrator to read back, and no keepAsks mark', () => {
  const tail = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`)
  const held = chained([SHORT('Disk ready', 'beta'), SHORT('Folders')]).map(one =>
    one.id === 'c1'
      ? { ...one, steps: one.steps.map(step => ({ ...step, result: { exitCode: 0, tail, at: NOW }, keepAsks: true as const })) }
      : one,
  )
  const kept = endList([], held[0] as Checklist, 'closed', NOW)[0]?.steps?.[0]

  expect(kept?.result).toEqual({ exitCode: 0, tail: ['line 16', 'line 17', 'line 18', 'line 19', 'line 20'], at: NOW })
  expect(kept?.keepAsks).toBe(undefined)
})

test('a list closed before it was finished keeps its steps too; a list outside a chain keeps none', () => {
  const held = chained([SHORT('Disk ready', 'beta'), SHORT('Folders')])
  const closed = endList([], held[0] as Checklist, 'closed', NOW)
  const [lone] = opened()

  expect(closed[0]?.steps?.map(step => step.state)).toEqual(['current', 'waiting'])
  expect(endList([], lone as Checklist, 'finished', NOW)[0]?.steps).toBe(undefined)
  expect(advance(finish(opened(), 'c1'), [], NOW).ends[0]?.steps).toBe(undefined)
})

test('the kept list is gone once its chain has no open list left', () => {
  const first = advance(finish(chained([SHORT('Disk ready', 'beta'), SHORT('Folders')]), 'c1'), [], NOW)
  expect(keptOf(first.ends)).toEqual(['c1'])

  // The last list finished: nothing of the chain is open, nothing is kept.
  const last = advance(finish(first.held, 'c2'), first.ends, LATER)
  expect(last.held).toEqual([])
  expect(keptOf(last.ends)).toEqual([])
  // The last list closed instead: the same.
  const gone = closeChecklist('c2', first.held)
  if ('error' in gone) throw new Error(gone.error)
  const closedEnds = endList(first.ends, first.held[0] as Checklist, 'closed', LATER)
  expect(keptOf(advance(gone.held, closedEnds, LATER).ends)).toEqual([])
})

test('no click, run, step change or go acts on the kept list: it is not open', () => {
  const first = advance(finish(chained([SHORT('Disk ready', 'beta'), { project: 'alpha', title: 'Folders', steps: [{ text: 'x', command: 'ls' }] }]), 'c1'), [], NOW)

  for (const action of ['done', 'skip', 'failed']) {
    expect(pageStep(first.held, { checklist: 'c1', step: 1, action }, LATER)).toEqual({ error: 'That checklist is no longer open.' })
  }
  expect(runCheck(first.held, { checklist: 'c1', step: 1, fingerprint: fingerprintOf('c1', 1, 'ls') }, new Set())).toEqual({
    error: 'That checklist is no longer open.',
    isLate: true,
  })
  expect(updateStep({ id: 'c1', step: 1, state: 'waiting' }, first.held, LATER)).toEqual({ error: 'No open checklist "c1".' })
  expect(goList('c1', first.held, first.ends, LATER)).toEqual({ error: 'No open checklist "c1".' })
  expect(runResult(first.held, 'c1', 1, { exitCode: 0, tail: [] }, LATER)).toBe(first.held)
})

test('the kept list survives a restart; a damaged one loses only its steps, and nothing else goes with it', () => {
  const first = advance(answered(finish(chained([SHORT('Disk ready', 'beta'), SHORT('Folders')]), 'c1'), 'c1'), [], NOW)
  const stored = JSON.parse(JSON.stringify(first.ends)) as ListEnd[]

  expect(restoreEnds(stored)).toEqual(first.ends)
  const other: ListEnd = { id: 'c9', project: 'alpha', title: 'Other', how: 'finished', at: NOW }
  for (const steps of [[], 'x', [{ kind: 'nope', text: 'x', state: 'done' }], Array.from({ length: 21 }, () => ({ kind: 'do', text: 'x', state: 'done' }))]) {
    const restored = restoreEnds([{ ...stored[0], steps }, other])
    expect(restored.map(one => [one.id, one.steps])).toEqual([
      ['c1', undefined],
      ['c9', undefined],
    ])
  }
})

test('a list of the chain that never opened, closed, keeps nothing and leaves the kept list to the list in front', () => {
  const first = advance(finish(chained([SHORT('Disk ready', 'beta'), SHORT('Folders'), SHORT('Shares')]), 'c1'), [], NOW)
  const waiting = first.held.find(one => one.id === 'c3') as Checklist
  const gone = closeChecklist('c3', first.held)
  if ('error' in gone) throw new Error(gone.error)

  const ends = advance(gone.held, endList(first.ends, waiting, 'closed', LATER), LATER).ends
  expect(keptOf(ends)).toEqual(['c1'])
  expect(ends.map(one => one.id)).toEqual(['c1', 'c3'])
})

// --- what waits for the user now: a run going, a step being fixed ----------

const RUN_LIST = { project: 'alpha', title: 'Set it up', steps: [{ text: 'Run the setup.', command: 'npm run setup' }, { text: 'Next.' }] }
// The run list, and a second one that waits for it.
const withWaiting = (held: Checklist[]): Checklist[] => {
  const done = postAfter({ ...RUN_LIST, after: 'c1' }, held, REPOS, NOW, 'c2', 'q1')
  if ('error' in done) throw new Error(done.error)

  return done.held
}

test('a run the session reports as good closes its step, and the list goes on', () => {
  const start = opened(RUN_LIST)
  const good = runResult(start, 'c1', 1, { exitCode: null, tail: ['Setup done.'], worked: true }, NOW)

  expect(states(good)).toEqual(['done', 'current'])
  expect(good[0]?.steps[0]?.result).toEqual({ exitCode: null, tail: ['Setup done.'], at: NOW })
  // Not good, or not said: the step stays for the user to judge, as before.
  expect(states(runResult(start, 'c1', 1, { exitCode: null, tail: ['Error'], worked: false }, NOW))).toEqual(['current', 'waiting'])
  expect(states(runResult(start, 'c1', 1, { exitCode: null, tail: ['?'] }, NOW))).toEqual(['current', 'waiting'])
})

test('a good run does not close a step that asks the user for an answer', () => {
  const start = opened({ project: 'alpha', title: 'Run it', steps: [{ text: 'Run the tests.', command: 'npm test', asks: 'the last line it printed' }, { text: 'Next.' }] })

  expect(states(runResult(start, 'c1', 1, { exitCode: null, tail: ['12 passed'], worked: true }, NOW))).toEqual(['current', 'waiting'])
})

test('the step in front of the user can be marked as being fixed, which turns its Run off, and the fix takes the mark away', () => {
  const start = opened(RUN_LIST)
  const marked = markFixing({ id: 'c1', step: 1, fixing: '  The setup script   is broken; ' + 'x'.repeat(10) }, start, NOW)
  if ('error' in marked) throw new Error(marked.error)

  expect(marked.held[0]?.steps[0]?.fixing).toEqual({ text: 'The setup script is broken; xxxxxxxxxx', at: NOW })
  expect(marked.isFixed).toBe(false)
  expect(marked.answer).toBe(
    'Recorded: step 1 of "Set it up" is being fixed. It is off the user\'s list and its Run button is off until you report the fix with fixed.',
  )
  expect(runCheck(marked.held, { checklist: 'c1', step: 1, fingerprint: print(marked.held, 1) }, new Set())).toEqual({
    error: 'That step is being fixed (The setup script is broken; xxxxxxxxxx): Run is off until the fix is in.',
  })
  // It survives a restart of the dashboard.
  expect(restoreChecklists(marked.held, null, 1).held[0]?.steps[0]?.fixing).toEqual(marked.held[0]?.steps[0]?.fixing)

  const fixed = markFixing({ id: 'c1', step: 1, fixed: 'The script is fixed in pull request 3.' }, marked.held, NOW + 5)
  if ('error' in fixed) throw new Error(fixed.error)
  expect(fixed.held[0]?.steps[0]?.fixing).toBe(undefined)
  expect(fixed.held[0]?.steps[0]?.note).toBe('Fixed: The script is fixed in pull request 3.')
  expect(fixed.isFixed).toBe(true)
  expect(fixed.answer).toBe('Recorded: step 1 of "Set it up" is fixed. The user is alerted that it waits for them again.')
  expect('command' in runCheck(fixed.held, { checklist: 'c1', step: 1, fingerprint: print(fixed.held, 1) }, new Set())).toBe(true)
})

test('a step the user said did not work is in front again once it is fixed', () => {
  const start = opened(RUN_LIST)
  const failed = pageStep(start, { checklist: 'c1', step: 1, action: 'failed', note: 'It hangs.' }, NOW)
  if ('error' in failed) throw new Error(failed.error)
  const marked = markFixing({ id: 'c1', step: 1, fixing: 'It hangs on the proxy.' }, failed.held, NOW + 1)
  if ('error' in marked) throw new Error(marked.error)
  const fixed = markFixing({ id: 'c1', step: 1, fixed: 'The proxy is set.' }, marked.held, NOW + 2)
  if ('error' in fixed) throw new Error(fixed.error)

  expect(states(fixed.held)).toEqual(['current', 'waiting'])
})

test('a fixing mark is refused when it does not fit', () => {
  const start = opened(RUN_LIST)
  const refused = (input: Record<string, unknown>, held = start) => {
    const done = markFixing(input, held, NOW)
    return 'error' in done ? done.error : 'taken'
  }

  expect(refused({ id: 'c9', step: 1, fixing: 'x' })).toBe('No open checklist "c9".')
  expect(refused({ id: 'c1', step: 5, fixing: 'x' })).toBe('"Set it up" has steps 1 to 2.')
  expect(refused({ id: 'c1', step: 2, fixing: 'x' })).toBe(
    'Step 2 is not the step in front of the user: only that one can be marked as being fixed.',
  )
  expect(refused({ id: 'c1', step: 1, fixing: '  ' })).toBe('"fixing" is why the step is being fixed, one line of at most 200 characters.')
  expect(refused({ id: 'c1', step: 1, fixing: 'x'.repeat(201) })).toBe('"fixing" is why the step is being fixed, one line of at most 200 characters.')
  expect(refused({ id: 'c1', step: 1, fixing: 'a', fixed: 'b' })).toBe('Give fixing or fixed, not both.')
  expect(refused({ id: 'c1', step: 1, fixed: 'Done.' })).toBe('Step 1 of "Set it up" is not marked as being fixed.')
  expect(refused({ id: 'c1', step: 1, fixed: 7 })).toBe('"fixed" is what was fixed, one line of at most 200 characters.')
  expect(refused({ id: 'c2', step: 1, fixing: 'x' }, withWaiting(start))).toBe('That list waits for list 1 and cannot be worked yet.')
})

test('a step that is finished loses its fixing mark', () => {
  const start = opened(RUN_LIST)
  const marked = markFixing({ id: 'c1', step: 1, fixing: 'Broken.' }, start, NOW)
  if ('error' in marked) throw new Error(marked.error)
  const skipped = updateStep({ id: 'c1', step: 1, state: 'skipped' }, marked.held, NOW + 1)
  if ('error' in skipped) throw new Error(skipped.error)

  expect(skipped.held[0]?.steps[0]?.fixing).toBe(undefined)
})

test('a list is the user\'s turn only while no run of its step is asked for or going and the step is not being fixed', () => {
  const start = opened(RUN_LIST)
  const [list] = start
  if (list === undefined) throw new Error('no list')
  const marked = markFixing({ id: 'c1', step: 1, fixing: 'Broken.' }, start, NOW)
  if ('error' in marked) throw new Error(marked.error)

  expect(isUsersTurn(list, [])).toBe(true)
  expect(isUsersTurn(list, ['c1:1'])).toBe(false)
  // A run of another list, or of a step that is no longer in front, does not count.
  expect(isUsersTurn(list, ['c2:1', 'c1:2'])).toBe(true)
  expect(marked.held[0] && isUsersTurn(marked.held[0], [])).toBe(false)
  const waiting = withWaiting(start)[1]
  expect(waiting && isUsersTurn(waiting, [])).toBe(false)
})
