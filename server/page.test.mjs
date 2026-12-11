// The rule by which the page ends "Merging…" and "Publishing…", taken out of page.html and
// run here: the page has no test runner of its own.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const page = await readFile(new URL('./page.html', import.meta.url), 'utf8')

// The constant and the function, as the page defines them.
const source = name => {
  const found = page.match(new RegExp(`^const ${name} = [\\s\\S]*?\\n(?=\\n)`, 'm'))
  assert.ok(found, `page.html defines ${name}`)

  return found[0]
}
const isClickOver = new Function(`${source('CLICK_SHOWN_MS')}\n${source('isClickOver')}\nreturn isClickOver`)()
const mergeBlockOf = new Function(`${source('mergeBlockOf')}\nreturn mergeBlockOf`)()

const AT = 1_000_000
const board = (sentAt, now = sentAt) => ({ sentAt, now })

test('a click is over once what it acted on is gone from the card', () => {
  assert.equal(isClickOver(true, null, AT, board(AT + 1)), true)
})

test('a note ends a click only when it comes on a board sent after the click', () => {
  // A board sent before the click can still carry the line of an earlier try.
  assert.equal(isClickOver(false, 'Merge failed: earlier', AT, board(AT - 1, AT + 5_000)), false)
  assert.equal(isClickOver(false, 'Merge failed: now', AT, board(AT + 1)), true)
  assert.equal(isClickOver(false, null, AT, board(AT + 1)), false)
})

test('after two minutes a click is over in any case, so a click lost on the way leaves no dead button', () => {
  assert.equal(isClickOver(false, null, AT, board(AT + 1, AT + 120_000)), false)
  assert.equal(isClickOver(false, null, AT, board(AT + 1, AT + 120_001)), true)
})

test('Merge and Publish both go by that one rule', () => {
  // One call for each.
  assert.equal((page.match(/isClickOver\(/g) ?? []).length, 2)
  assert.match(page, /merging\.set\(key, Date\.now\(\) \+ skew\)/)
  assert.match(page, /publishing\.set\(key, Date\.now\(\) \+ skew\)/)
  // The merge is judged by its own block, not the card's first one.
  assert.match(page, /const still = mergeBlockOf\(next\.view, key\)\n\s*if \(isClickOver\(!still, still && still\.mergeNote, at, next\)\)/)
})

test('a Merge click is judged by the block of its own pull request, on the card or in its window', () => {
  const block = (pr, mergeNote = null) => ({ merge: { repo: 'alpha', pr }, mergeNote })
  const view = {
    cards: [
      { repo: 'beta', ...block(1, 'Merge failed: beta') },
      { repo: 'alpha', ...block(7, 'Merge failed: the first'), detail: { morePulls: [block(8), block(9, 'Merge failed: the third')] } },
    ],
  }

  assert.equal(mergeBlockOf(view, 'alpha#7').mergeNote, 'Merge failed: the first')
  assert.equal(mergeBlockOf(view, 'alpha#8').mergeNote, null)
  assert.equal(mergeBlockOf(view, 'alpha#9').mergeNote, 'Merge failed: the third')
  // Gone, or shown without a Merge button (conflicts): the click is over.
  assert.equal(mergeBlockOf(view, 'alpha#10'), undefined)
  assert.equal(mergeBlockOf({ cards: [{ repo: 'alpha', merge: null, mergeNote: 'x' }] }, 'alpha#7'), undefined)
  assert.equal(mergeBlockOf(null, 'alpha#7'), undefined)
})

// The block of a chain of lists, built with a stand-in for the page's DOM:
// each element records its tag, class, text and children.
const fakeEl = (tag, className, text) => ({
  tag,
  className: className || '',
  text,
  children: [],
  append(...kids) {
    this.children.push(...kids)
  },
})
const tree = node => [node, ...node.children.flatMap(tree)]
const chainBlockWith = open =>
  new Function(
    'el',
    'winOpen',
    `const disclose = (key, label) => el('button', 'wfold', label)\n${source('CHAIN_MARKS')}\n${source('queuedSteps')}\n${source('chainBlock')}\nreturn chainBlock`,
  )(fakeEl, new Set(open))

const CHAIN_WAIT = {
  key: 'chain:q1',
  kind: 'queued',
  chainTitle: 'Server setup',
  chain: [
    { place: 1, title: 'Disk ready', project: 'other', state: 'done', words: 'done 5 min ago', checklist: null },
    { place: 2, title: 'Folders', project: 'alpha', state: 'waits', words: '2 steps · Waits for list 1', checklist: 'c2' },
  ],
}
const QUEUED = [
  {
    id: 'c2',
    steps: [
      { number: 1, text: 'Plug in the disk.', command: null, where: null, asks: null, cannotUndo: false },
      { number: 2, text: 'Format it.', command: 'mkfs -t ext4 /dev/sdx', where: 'on the board', asks: 'what it printed', cannotUndo: true },
    ],
  },
]

test('a list that waits shows greyed: its steps open to read, with no button to act and no box to type in', () => {
  const closed = tree(chainBlockWith([])('alpha', CHAIN_WAIT, QUEUED))
  const opened = tree(chainBlockWith(['chain:q1:see:c2'])('alpha', CHAIN_WAIT, QUEUED))

  // Folded, the waiting list is one line with a click to see its steps.
  assert.deepEqual(closed.filter(node => node.tag === 'button').map(node => [node.className, node.text]), [['wfold', 'Its 2 steps']])
  assert.equal(closed.some(node => node.text === '1. Plug in the disk.'), false)
  // Opened, its steps are there to read, the command with its place.
  assert.ok(opened.some(node => node.text === '1. Plug in the disk.'))
  assert.ok(opened.some(node => node.tag === 'code' && node.text === '[on the board] mkfs -t ext4 /dev/sdx'))
  for (const nodes of [closed, opened]) {
    assert.deepEqual(nodes.filter(node => node.tag === 'button').map(node => node.className), ['wfold'])
    assert.equal(nodes.some(node => ['textarea', 'input'].includes(node.tag)), false)
  }
  // The list of another project names it; the window's own does not.
  assert.ok(closed.some(node => node.text === '✓ 1. Disk ready (other)'))
  assert.ok(closed.some(node => node.text === '2. Folders'))
})

test('a queued row is drawn from the chain alone, never with the step card and its buttons', () => {
  const branch = page.match(/if \(wait\.kind === 'queued'\) \{[\s\S]*?\n {6}return\n {4}\}/)
  assert.ok(branch, 'drawWaits has a branch for queued rows')
  assert.match(branch[0], /chainBlock\(/)
  assert.doesNotMatch(branch[0], /handNow|stepNow/)
})

test('the heading of what waits says "for you" only while a row there is the user\'s to act on', () => {
  const waitsHeading = new Function(`${source('waitsHeading')}\nreturn waitsHeading`)()

  assert.equal(waitsHeading([{ kind: 'queued' }]), 'Waits')
  assert.equal(waitsHeading([{ kind: 'queued' }, { kind: 'queued' }]), 'Waits')
  assert.equal(waitsHeading([{ kind: 'queued' }, { kind: 'steps' }]), 'Waits for you')
  assert.equal(waitsHeading([{ kind: 'question' }]), 'Waits for you')
  // The window writes it into the heading each time it draws the rows.
  assert.match(page, /id="now-waits-head">Waits for you</)
  assert.match(page, /setText\(winEl\('now-waits-head'\), waitsHeading\(now\.waits\)\)/)
})
