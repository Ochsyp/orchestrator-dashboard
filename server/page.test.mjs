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
})
