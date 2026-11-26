// The page's answer boxes take as much as the mod accepts: a longer answer
// would be refused after it was typed, a shorter box would cut it.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const read = name => readFile(new URL(name, import.meta.url), 'utf8')

const limitsIn = text =>
  Object.fromEntries(
    ['MAX_ANSWER', 'MAX_STEP_ANSWER'].map(name => [
      name,
      Number(new RegExp(`const ${name} = (\\d+)`).exec(text)?.[1]),
    ]),
  )

test('the page and the mod agree on how long an answer may be', async () => {
  const mod = limitsIn(await read('../hooks/util.ts'))
  const page = limitsIn(await read('./page.html'))

  assert.deepEqual(mod, { MAX_ANSWER: 2000, MAX_STEP_ANSWER: 4000 })
  assert.deepEqual(page, mod)
})
