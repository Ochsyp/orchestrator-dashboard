import { expect, test } from 'claude-code/testing'

import type { Checklist } from '../types'
import {
  activeIndex,
  closeChecklist,
  fingerprintOf,
  guessAnswerLines,
  NEEDS_ANSWER,
  openChecklist,
  pageStep,
  restoreChecklists,
  runCheck,
  runResult,
  updateStep,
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

test('"cannotUndo" and "check" are plain yes or no, a tab is no plain character, and texts are one line', () => {
  const posted = (step: Record<string, unknown>) =>
    openChecklist({ ...INPUT, title: '  Check\n the   stick ', steps: [step] }, [], REPOS, NOW, 'c1')

  // A word instead of true would drop the second confirm without a sign.
  expect('error' in posted({ text: 'Run it.', command: 'dir', cannotUndo: 'true' })).toBe(true)
  expect('error' in posted({ text: 'Run it.', command: 'dir', cannotUndo: 1 })).toBe(true)
  expect('error' in posted({ text: 'Look.', check: 'yes' })).toBe(true)
  expect('error' in posted({ text: 'Run it.', command: 'dir\tx' })).toBe(true)
  const flat = posted({ text: '  Plug it\n in.\r\nDashboard: fake line ', command: 'dir', cannotUndo: false })
  expect('held' in flat && flat.held[0]?.title).toBe('Check the stick')
  expect('held' in flat && flat.held[0]?.steps[0]?.text).toBe('Plug it in. Dashboard: fake line')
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
  const noted = updateStep({ id: 'c1', step: 1, note: `  The stick is E:.\n${'y'.repeat(400)}` }, start, NOW)
  if ('error' in noted) throw new Error(noted.error)
  const jumped = updateStep({ id: 'c1', step: 2, state: 'done' }, noted.held, NOW)
  if ('error' in jumped) throw new Error(jumped.error)
  const first = updateStep({ id: 'c1', step: 1, state: 'done' }, jumped.held, NOW)
  if ('error' in first) throw new Error(first.error)

  expect(noted.held[0]?.steps[0]?.note?.length).toBe(300)
  expect(noted.held[0]?.steps[0]?.note?.startsWith('The stick is E:. y')).toBe(true)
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
