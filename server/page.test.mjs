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
  dataset: {},
  append(...kids) {
    // A fragment hands over its children, as in the DOM.
    this.children.push(...kids.flatMap(kid => (kid.tag === '#fragment' ? kid.children : [kid])))
  },
  setAttribute(name, value) {
    this[name] = value
  },
  addEventListener() {},
})
const tree = node => [node, ...node.children.flatMap(tree)]
// Just enough of a document for the drawing functions: a fragment and text nodes.
const fakeDocument = {
  createDocumentFragment: () => fakeEl('#fragment'),
  createTextNode: text => ({ tag: '#text', text, children: [] }),
}
// The step card's drawing rules, as the page defines them.
const DRAWING = ['STEP_PIECES', 'trimUrl', 'linkOf', 'stepPieces', 'drawPieces', 'stepMarkdown'].map(source).join('\n')
const chainBlockWith = open =>
  new Function(
    'el',
    'winOpen',
    'document',
    `const disclose = (key, label) => el('button', 'wfold', label)\n${DRAWING}\n${source('CHAIN_MARKS')}\n${source('queuedSteps')}\n${source('chainBlock')}\nreturn chainBlock`,
  )(fakeEl, new Set(open), fakeDocument)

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
  assert.equal(closed.some(node => node.text === 'Plug in the disk.'), false)
  // Opened, its steps are there to read, drawn like the step card's text,
  // the command with its place.
  assert.ok(opened.some(node => node.text === 'Plug in the disk.'))
  assert.ok(opened.some(node => node.text === '1.'))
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
  assert.doesNotMatch(branch[0], /stepCard|stepNow/)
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

// The step card. Its rules are pure functions of the page, run here with a
// stand-in for the DOM.
const drawing = new Function('el', 'document', `${DRAWING}\nreturn { stepPieces, stepMarkdown }`)(fakeEl, fakeDocument)
const kinds = pieces => pieces.map(piece => [piece.kind, piece.text, ...(piece.href ? [piece.href] : [])])

test('in a step only http and https become links; a bare one shows its host and path, and a dot at its end stays outside', () => {
  const { stepPieces } = drawing

  assert.deepEqual(kinds(stepPieces('What each line means: https://example.com/docs/imaging.')), [
    ['text', 'What each line means: '],
    ['link', 'example.com/docs/imaging', 'https://example.com/docs/imaging'],
    ['text', '.'],
  ])
  assert.deepEqual(kinds(stepPieces('[the docs](http://example.com/a) and HTTPS://EXAMPLE.COM/')), [
    ['link', 'the docs', 'http://example.com/a'],
    ['text', ' and '],
    ['link', 'EXAMPLE.COM', 'https://example.com/'],
  ])
  // A bracket closes the link only when the address did not open one.
  assert.deepEqual(kinds(stepPieces('(see https://example.com/x) or https://example.com/a_(b),')), [
    ['text', '(see '],
    ['link', 'example.com/x', 'https://example.com/x'],
    ['text', ') or '],
    ['link', 'example.com/a_(b)', 'https://example.com/a_(b)'],
    ['text', ','],
  ])
  // Every other scheme stays text, written or bare.
  for (const text of ['javascript:alert(1)', '[x](javascript:alert(1))', 'data:text/html,<b>x</b>', 'file:///C:/x', '[x](file:///C:/x)']) {
    const pieces = stepPieces(text)
    assert.equal(pieces.some(piece => piece.kind === 'link'), false, text)
    assert.equal(pieces.map(piece => piece.text).join(''), text)
  }
  // Inside backticks nothing is a link; bold is bold.
  assert.deepEqual(kinds(stepPieces('`curl https://example.com` then **wait**')), [
    ['code', 'curl https://example.com'],
    ['text', ' then '],
    ['strong', 'wait'],
  ])
})

test('a step text makes no element but p, ul, ol, li, code, strong, a and br, and a link opens in a new tab without the opener', () => {
  const text = [
    '# A heading is a plain line',
    '> so is a quote',
    '<script>alert(1)</script> *not italic*',
    '',
    '- The file: `a.img`',
    '- The card: **B**',
    '',
    '1. first',
    '2. second, https://example.com/x',
    '',
    '```',
    'a fence is plain text',
    '```',
  ].join('\n')
  const nodes = tree(drawing.stepMarkdown(text)).slice(1)
  const tags = new Set(nodes.map(node => node.tag).filter(tag => tag !== '#text'))

  assert.deepEqual([...tags].sort(), ['a', 'br', 'code', 'li', 'ol', 'p', 'strong', 'ul'])
  const link = nodes.find(node => node.tag === 'a')
  assert.deepEqual([link.href, link.target, link.rel], ['https://example.com/x', '_blank', 'noopener noreferrer'])
  // The markup in the text is text: it never becomes an element.
  assert.ok(nodes.some(node => node.tag === '#text' && node.text.includes('<script>alert(1)</script> *not italic*')))
  assert.ok(nodes.some(node => node.tag === '#text' && node.text === 'A heading is a plain line'))
  // Lines of one paragraph are parted by a line break; an empty line starts a new paragraph.
  const paragraphs = nodes.filter(node => node.tag === 'p')
  assert.equal(paragraphs.length, 2)
  assert.equal(paragraphs[0].children.filter(node => node.tag === 'br').length, 2)
})

// A chain of two lists: the one being worked (c1, at its step 2) and one that waits (c2).
const CARD_LIST = {
  id: 'c1',
  project: 'alpha',
  title: 'Replace the image',
  place: 'list 1 of 2',
  nextList: 'c2',
  canFail: true,
  steps: [
    { number: 1, state: 'done', text: 'Plug it in.', answer: 'it is in', where: null, command: null, warn: null, expect: null, takes: null },
    {
      number: 2, state: 'current', isActive: true, text: 'Write it.', where: 'on the board', command: 'dd if=a of=b',
      warn: 'Finish before 18:00.', expect: 'A line `ok`.', takes: 'about 25 minutes', asks: 'the last line', cannotUndo: true,
    },
    { number: 3, state: 'waiting', text: 'Unplug it.', where: null, command: null, warn: null, expect: null, takes: null },
  ],
}
const CARD_QUEUED = [
  {
    id: 'c2',
    title: 'Media paths',
    place: 'list 2 of 2',
    waits: 'Waits for list 1',
    nextList: null,
    steps: [{ number: 1, text: 'Make the folder.', command: 'mkdir /srv/media', where: 'on the board', warn: null, expect: null, takes: null, asks: null, cannotUndo: false }],
  },
]
const roadFns = new Function(
  `${['STATE_WORDS', 'ENDED_WORDS', 'roadOf', 'lookAt', 'navOf', 'bandOf', 'stepLineOf', 'keyMove', 'MAX_CMD_LINES', 'cmdFoldOf'].map(source).join('\n')}
return { roadOf, lookAt, navOf, bandOf, stepLineOf, keyMove, cmdFoldOf }`,
)()

test('Previous and Next walk the list, then read on into the list that waits behind it', () => {
  const { roadOf, lookAt, navOf, stepLineOf } = roadFns
  const road = roadOf(CARD_LIST, CARD_QUEUED)

  assert.deepEqual(road.map(entry => [entry.list.id, entry.step.number, entry.isQueued]), [
    ['c1', 1, false],
    ['c1', 2, false],
    ['c1', 3, false],
    ['c2', 1, true],
  ])
  assert.deepEqual(navOf(road, 1), { hasPrevious: true, hasNext: true, next: 'Next' })
  // At the list's last step, Next names the list it reads into.
  assert.deepEqual(navOf(road, 2), { hasPrevious: true, hasNext: true, next: 'Next list: Media paths' })
  assert.deepEqual(navOf(road, 3), { hasPrevious: true, hasNext: false, next: 'Next' })
  assert.equal(navOf(road, 0).hasPrevious, false)
  // The step line: the current step with where and how long; another with its state.
  assert.equal(stepLineOf(road[1], true), 'Step 2 of 3 · on the board · about 25 minutes')
  assert.equal(stepLineOf(road[0], false), 'Step 1 of 3 · done')
  assert.equal(stepLineOf(road[2], false), 'Step 3 of 3 · still to come')
  assert.equal(stepLineOf(road[3], false), 'Step 1 of 1 · still to come · on the board')
  // A look at a step that is gone falls back to the current step.
  assert.equal(lookAt(road, { id: 'c2', number: 1, from: 2 }, 1), 3)
  assert.equal(lookAt(road, { id: 'c9', number: 1, from: 2 }, 1), 1)
  assert.equal(lookAt(road, null, 1), 1)
  // A board from older hooks has no list behind: the card walks its own steps.
  assert.equal(roadOf({ ...CARD_LIST, nextList: undefined }, CARD_QUEUED).length, 3)
})

test('the band says where the user looks, and says it when the current step moved meanwhile', () => {
  const { roadOf, bandOf } = roadFns
  const road = roadOf(CARD_LIST, CARD_QUEUED)

  assert.equal(bandOf(road, 1, 1, null), null)
  // In the list that waits behind, the band names the list in front.
  assert.deepEqual(bandOf(road, 3, 1, { from: 2 }), { text: 'You are looking ahead.', button: 'Back to Replace the image, step 2' })
  assert.deepEqual(bandOf(road, 0, 1, { from: 2 }), { text: 'You are looking back.', button: 'Back to step 2' })
  assert.deepEqual(bandOf(road, 0, 1, { from: 1 }), { text: 'Step 2 is the current step now.', button: 'Go to it' })
})

test('the arrows move between steps and Escape goes back to the current step', () => {
  const { keyMove } = roadFns

  assert.equal(keyMove('ArrowRight', 4, 1, 1), 2)
  assert.equal(keyMove('ArrowLeft', 4, 1, 1), 0)
  assert.equal(keyMove('ArrowLeft', 4, 0, 1), null)
  assert.equal(keyMove('ArrowRight', 4, 3, 1), null)
  assert.equal(keyMove('Escape', 4, 3, 1), 1)
  // Escape while on the current step is left to the window, which closes.
  assert.equal(keyMove('Escape', 4, 1, 1), null)
  assert.equal(keyMove('Enter', 4, 1, 1), null)
})

test('a command over 6 lines is folded to 6, with a click to show all of it', () => {
  const { cmdFoldOf } = roadFns

  assert.deepEqual(cmdFoldOf(6, false), { isFolded: false, label: null })
  assert.deepEqual(cmdFoldOf(9, false), { isFolded: true, label: 'Show all 9 lines' })
  assert.deepEqual(cmdFoldOf(9, true), { isFolded: false, label: 'Show the first 6 lines' })
})

test('a step looked at is read-only: no button but Copy, Previous, Next and Back, and no box to type in', () => {
  const { roadOf } = roadFns
  const road = roadOf(CARD_LIST, CARD_QUEUED)
  const lookCard = new Function(
    'el',
    'document',
    'winOpen',
    `${DRAWING}
${['STATE_WORDS', 'ENDED_WORDS', 'navOf', 'bandOf', 'stepLineOf', 'cardHead', 'commandBlock', 'stepParts', 'lookCard'].map(source).join('\n')}
const goTo = () => {}
const copyText = async () => true
return lookCard`,
  )(fakeEl, fakeDocument, new Set())
  // The fold of a long command is a button only once the command is measured on screen.
  const labels = nodes =>
    nodes.filter(node => ['button', 'textarea', 'input'].includes(node.tag) && !node.hidden).map(node => `${node.tag}:${node.text}`)

  // Ahead into the list that waits: greyed, with what it waits for.
  const ahead = tree(lookCard(CARD_LIST, road, 3, 1, { id: 'c2', number: 1, from: 2 }))
  assert.deepEqual(labels(ahead), ['button:Back to Replace the image, step 2', 'button:‹ Previous', 'button:Next ›', 'button:Copy'])
  assert.ok(ahead.some(node => node.text === 'Waits for list 1'))
  assert.ok(ahead.some(node => node.text === 'Media paths'))
  assert.ok(ahead.some(node => node.tag === 'code' && node.text === 'mkdir /srv/media'))
  // Back at a done step: the answer given, and still nothing to act on.
  const back = tree(lookCard(CARD_LIST, road, 0, 1, { id: 'c1', number: 1, from: 2 }))
  assert.deepEqual(labels(back), ['button:Back to step 2', 'button:‹ Previous', 'button:Next ›'])
  assert.ok(back.some(node => node.text === 'Your answer: it is in'))
  // The warning stands above the command, "You should see" under it.
  const current = tree(lookCard(CARD_LIST, road, 1, 1, { id: 'c1', number: 2, from: 2 }))
  const at = text => current.findIndex(node => node.text === text)
  assert.ok(at('Finish before 18:00.') < current.findIndex(node => node.text === 'dd if=a of=b'))
  assert.ok(current.findIndex(node => node.text === 'dd if=a of=b') < at('You should see'))
})

// The list before, kept by the chain: the card reads back into it.
const CARD_BEFORE = {
  id: 'c0',
  title: 'Disk ready',
  place: 'list 1 of 3',
  ended: 'Finished 5 min ago',
  steps: [
    { number: 1, state: 'done', text: 'Find the disk.', asks: 'its name', answer: 'disk-one', command: null, where: null, warn: null, expect: null, takes: null, note: null, userNote: null, cannotUndo: false },
    { number: 2, state: 'failed', text: 'List it.', command: 'ls -l', where: null, warn: null, expect: null, takes: null, note: null, userNote: 'Nothing showed.', asks: null, answer: null, cannotUndo: false },
    { number: 3, state: 'waiting', text: 'Label it.', command: null, where: null, warn: null, expect: null, takes: null, note: null, userNote: null, asks: null, answer: null, cannotUndo: false },
  ],
}

test('Previous at the first step reads back into the list before it in the chain, read-only, with the answers given', () => {
  const { roadOf, navOf, stepLineOf, bandOf } = roadFns
  const road = roadOf({ ...CARD_LIST, before: CARD_BEFORE }, CARD_QUEUED)

  assert.deepEqual(road.map(entry => [entry.list.id, entry.step.number, Boolean(entry.isEnded)]), [
    ['c0', 1, true],
    ['c0', 2, true],
    ['c0', 3, true],
    ['c1', 1, false],
    ['c1', 2, false],
    ['c1', 3, false],
    ['c2', 1, false],
  ])
  // From the first step of the list in front, Previous goes on back.
  assert.equal(navOf(road, 3).hasPrevious, true)
  assert.equal(navOf(road, 0).hasPrevious, false)
  assert.equal(navOf(road, 2).next, 'Next list: Replace the image')
  assert.equal(stepLineOf(road[0], false), 'Step 1 of 3 · done')
  assert.equal(stepLineOf(road[1], false), 'Step 2 of 3 · did not work')
  // A step the ended list never got to is not "still to come".
  assert.equal(stepLineOf(road[2], false), 'Step 3 of 3 · not done')
  assert.deepEqual(bandOf(road, 1, 4, { from: 2 }), { text: 'You are looking back.', button: 'Back to Replace the image, step 2' })
  // Without a chain, or from older hooks: the card starts at the list's own first step.
  assert.equal(roadOf({ ...CARD_LIST, before: null }, CARD_QUEUED)[0].list.id, 'c1')

  const lookCard = new Function(
    'el',
    'document',
    'winOpen',
    `${DRAWING}
${['STATE_WORDS', 'ENDED_WORDS', 'navOf', 'bandOf', 'stepLineOf', 'cardHead', 'commandBlock', 'stepParts', 'lookCard'].map(source).join('\n')}
const goTo = () => {}
const copyText = async () => true
return lookCard`,
  )(fakeEl, fakeDocument, new Set())
  const labels = nodes =>
    nodes.filter(node => ['button', 'textarea', 'input'].includes(node.tag) && !node.hidden).map(node => `${node.tag}:${node.text}`)
  const list = { ...CARD_LIST, before: CARD_BEFORE }
  const done = tree(lookCard(list, road, 0, 4, { id: 'c0', number: 1, from: 2 }))
  assert.deepEqual(labels(done), ['button:Back to Replace the image, step 2', 'button:‹ Previous', 'button:Next ›'])
  assert.ok(done.some(node => node.text === 'Disk ready'))
  assert.ok(done.some(node => node.text === 'Finished 5 min ago'))
  assert.ok(done.some(node => node.text === 'Your answer: disk-one'))
  // A command of the list before can be copied, never run.
  const failed = tree(lookCard(list, road, 1, 4, { id: 'c0', number: 2, from: 2 }))
  assert.deepEqual(labels(failed), ['button:Back to Replace the image, step 2', 'button:‹ Previous', 'button:Next ›', 'button:Copy'])
  assert.ok(failed.some(node => node.text === 'You said it did not work: Nothing showed.'))
})

test('the band names the list in front when the card shows another list', () => {
  const { roadOf, bandOf } = roadFns
  const road = roadOf({ ...CARD_LIST, before: CARD_BEFORE }, CARD_QUEUED)

  // Within the list in front, the step number is enough.
  assert.deepEqual(bandOf(road, 5, 4, { from: 2 }), { text: 'You are looking ahead.', button: 'Back to step 2' })
  // In the list before, or in one that waits behind, "step 2" would read as that list's step.
  assert.deepEqual(bandOf(road, 1, 4, { from: 2 }), { text: 'You are looking back.', button: 'Back to Replace the image, step 2' })
  assert.deepEqual(bandOf(road, 6, 4, { from: 2 }), { text: 'You are looking ahead.', button: 'Back to Replace the image, step 2' })
  assert.deepEqual(bandOf(road, 6, 4, { from: 1 }), { text: 'Step 2 of Replace the image is the current step now.', button: 'Go to it' })
  assert.deepEqual(bandOf(road, 5, 4, { from: 1 }), { text: 'Step 2 is the current step now.', button: 'Go to it' })
})

const nextAfter = new Function(`${source('nextAfter')}\nreturn nextAfter`)()

test('after the last Done of a list, the next list of its chain opens in the same window, or is named when it is of another project', () => {
  const open = [
    { id: 'c2', project: 'alpha', title: 'Media paths' },
    { id: 'c7', project: 'beta', title: 'Shares' },
  ]

  assert.deepEqual(nextAfter({ nextList: 'c2' }, open, 'alpha'), { open: 'steps:c2' })
  assert.deepEqual(nextAfter({ nextList: 'c7' }, open, 'alpha'), { line: 'Next: Shares (beta) is open now', repo: 'beta' })
  // The next list waits for the orchestrator's check, or there is none: nothing opens.
  assert.equal(nextAfter({ nextList: 'c3' }, open, 'alpha'), null)
  assert.equal(nextAfter({ nextList: null }, open, 'alpha'), null)
  assert.equal(nextAfter(undefined, open, 'alpha'), null)
})

test('a row that goes away while it is open hands over to the next list of its chain', () => {
  const draw = page.match(/^const drawWaits = [\s\S]*?\n\}\n/m)
  assert.ok(draw, 'page.html defines drawWaits')
  // Only a row that was open hands over, and the next list's row is opened.
  assert.match(draw[0], /if \(key\.startsWith\('steps:'\) && winOpen\.has\(key\)\) \{\n\s*const gone = rowNext\.get\(key\)\n\s*handed = nextAfter\(gone, allLists, one\.repo\) \|\| chainDoneOf\(gone, Boolean\(gone\) && endClicks\.has\(gone\.id\)\)/)
  assert.match(draw[0], /winOpen\.add\(handed\.open\)/)
  assert.match(draw[0], /rowNext\.set\(wait\.key, list\)/)
  // The line for a next list of another project is read out, and goes when the window closes or shows another project.
  assert.match(page, /<div class="wgroup" id="now-next" role="status" hidden><\/div>/)
  for (const name of ['closeWin', 'openWin']) {
    const fn = page.match(new RegExp(`^const ${name} = [\\s\\S]*?\\n\\}\\n`, 'm'))
    assert.match(fn[0], /nextNote = null/)
  }
  assert.match(page, /const note = nextNote && nextNote\.repo === openRepo \? nextNote : null\n {2}box\.hidden = !note/)
})

const isSaidStale = new Function(`${source('isSaidStale')}\nreturn isSaidStale`)()

test('the line read out for a step is stale once the step in front moves on or the list is gone', () => {
  const lists = [{ id: 'c1', steps: [{ number: 1, isActive: false }, { number: 2, isActive: true }] }]

  assert.equal(isSaidStale(null, lists), false)
  assert.equal(isSaidStale({ id: 'c1', number: 2 }, lists), false)
  assert.equal(isSaidStale({ id: 'c1', number: 1 }, lists), true)
  assert.equal(isSaidStale({ id: 'c9', number: 1 }, lists), true)
  // Closing the window, or opening another, clears it too.
  for (const name of ['closeWin', 'openWin']) {
    const fn = page.match(new RegExp(`^const ${name} = [\\s\\S]*?\\n\\}\\n`, 'm'))
    assert.ok(fn, `page.html defines ${name}`)
    assert.match(fn[0], /clearStepSaid\(\)/)
  }
})

// The heading of the step card, as the page draws it.
const headOf = new Function(
  'el',
  'document',
  'winOpen',
  `${['STATE_WORDS', 'ENDED_WORDS', 'navOf', 'stepLineOf', 'cardHead'].map(source).join('\n')}
const goTo = () => {}
return cardHead`,
)(fakeEl, fakeDocument, new Set())

test('a list in a chain is named once in its open row: the chain line names it, the card heading does not', () => {
  const { roadOf } = roadFns
  const list = { ...CARD_LIST, before: CARD_BEFORE }
  const road = roadOf(list, CARD_QUEUED)
  const texts = node => tree(node).map(one => one.text).filter(Boolean)

  // The chain line marks this list: the heading keeps its place and the step line.
  const named = texts(headOf(list, road, 4, 4, true))
  assert.equal(named.includes('Replace the image'), false)
  assert.ok(named.includes('List 1 of 2'))
  assert.ok(named.includes('Step 2 of 3 · on the board · about 25 minutes'))
  // Another step of the same list, looked at: still named once.
  assert.equal(texts(headOf(list, road, 5, 4, true)).includes('Replace the image'), false)
  // Another list looked at: its title says which one.
  assert.ok(texts(headOf(list, road, 6, 4, true)).includes('Media paths'))
  assert.ok(texts(headOf(list, road, 1, 4, true)).includes('Disk ready'))
  // No chain line: the heading names the list.
  assert.ok(texts(headOf(list, road, 4, 4, false)).includes('Replace the image'))
  // The window passes whether its row shows the chain line.
  assert.match(page, /\.\.\.stepCard\(list, queued, Boolean\(wait\.chain\)\)/)
})

const chainDoneOf = new Function(`${source('chainDoneOf')}\nreturn chainDoneOf`)()

test('after the last Done of a chain, the window says the whole chain is done', () => {
  const last = { id: 'c3', chain: 'Server setup, list 3 of 3', place: 'list 3 of 3', nextList: null }

  assert.deepEqual(chainDoneOf(last, true), { line: 'Server setup: all 3 lists done' })
  // Not after the user's own Done in this window, not the last list, or no chain: nothing.
  assert.equal(chainDoneOf(last, false), null)
  assert.equal(chainDoneOf({ ...last, place: 'list 2 of 3', chain: 'Server setup, list 2 of 3' }, true), null)
  assert.equal(chainDoneOf({ ...last, nextList: 'c4' }, true), null)
  assert.equal(chainDoneOf({ id: 'c5', chain: null, place: null, nextList: null }, true), null)
  assert.equal(chainDoneOf(undefined, true), null)
  // The click on a list's last step is what counts.
  assert.match(page, /if \(action !== 'failed' && step\.number === list\.steps\.length\) endClicks\.add\(list\.id\)/)
  // A click the dashboard did not take finished nothing.
  assert.match(page, /if \(!isTaken\) endClicks\.delete\(list\.id\)/)
  // A line without a project to open has no button.
  assert.match(page, /if \(note\.to\) \{/)
})

test('a button that goes off when its card is drawn again hands the focus to the step line, so the keyboard stays in the row', () => {
  const log = []
  const focused = { dataset: { fkey: 'done:c2:2' } }
  const fillIn = new Function('document', `${source('fill')}\nreturn fill`)({ activeElement: focused })
  const card = disabled => {
    const kids = [
      { dataset: { fkey: 'done:c2:2' }, disabled, focus: () => log.push('done') },
      { dataset: { fkey: 'sline:c2' }, focus: () => log.push('sline') },
    ]
    return { dataset: {}, contains: () => true, replaceChildren() {}, querySelectorAll: () => kids }
  }

  // Done was pressed: the rebuilt Done is off, the step line takes the focus.
  fillIn(card(true), 'a', () => [])
  assert.deepEqual(log, ['sline'])
  // A button still on gets the focus back, as before.
  fillIn(card(false), 'b', () => [])
  assert.deepEqual(log, ['sline', 'done'])
})

test('a held chain is a grey line under "Needs you": who must act, the project, why and since when; a click opens the window at the chain', () => {
  const heldRow = new Function('el', 'projectLabel', `${source('heldRow')}\nreturn heldRow`)(fakeEl, project => project)
  const opened = []
  const one = {
    key: 'held:q1',
    label: 'Orchestrator',
    project: 'alpha',
    text: 'Server setup: list 3 waits for the orchestrator to check list 2',
    age: 'finished 5 min ago',
    open: { project: 'alpha', at: 'chain:q1' },
  }
  const row = heldRow(one, (...args) => opened.push(args))

  assert.equal(row.tag, 'button')
  assert.equal(row.className, 'nrow held')
  assert.deepEqual(tree(row).filter(node => node.text !== undefined).map(node => node.text), [
    'Orchestrator',
    'alpha',
    'Server setup: list 3 waits for the orchestrator to check list 2',
    'finished 5 min ago',
  ])
  row.onclick()
  assert.deepEqual(opened, [['alpha', null, 'now', 'chain:q1']])
  // Without a time the line has no age.
  assert.equal(tree(heldRow({ ...one, age: null }, () => {})).some(node => node.text === null), false)
})

test('the grey lines stand under the rows of "Needs you", are not counted, and the window opens at the row they name', () => {
  const draw = source('drawNeeds')
  assert.match(draw, /const held = view && view\.held \? view\.held : \[\]/)
  assert.match(draw, /\.\.\.held\.map\(one => heldRow\(one, openWin\)\)/)
  // The count and the large heading go by the user's own rows alone.
  assert.match(draw, /classList\.toggle\('open', rows\.length > 0\)/)
  assert.match(draw, /textContent = rows\.length > 0 \? String\(rows\.length\) : ''/)
  assert.match(source('openWin'), /const openWin = \(repo, questionId, tab, at\) =>/)
  assert.match(source('openWin'), /questionId \? 'question:' \+ questionId : at \|\| views\.now\.openFirst/)
})

test('the filled Merge button goes by leads, on the card and in the window, and Publish steps back beside it', () => {
  // "Merge" and "Merge without checks" lead; the view decides, never the label.
  assert.equal(/label === 'Merge'/.test(page), false)
  assert.equal(/\.isReady\b/.test(page), false)
  assert.equal((page.match(/merge\.leads\b/g) ?? []).length, 2)
  assert.equal((page.match(/block\.leads\b/g) ?? []).length, 2)
})

test('Copy is the browser\'s alone, and says so when the browser refuses it', () => {
  // The helper puts nothing on the clipboard any more.
  assert.equal(/fetch\('\/copy'/.test(page), false)
  assert.equal(page.includes("'The browser did not copy it: press Ctrl+C'"), true)
})
