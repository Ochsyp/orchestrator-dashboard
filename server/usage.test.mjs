// Run with: node --test server/usage.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { symlinkSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { BUCKET_MS, OWN_NAME, slugOf, tokensOf } from './usage.mjs'

const SCRIPT = fileURLToPath(new URL('./usage.mjs', import.meta.url))
const T0 = Date.parse('2026-11-14T10:00:00Z')

// One line of a transcript: an answer of the model with its token counts.
const answer = (id, at, usage, extra = {}) =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: new Date(at).toISOString(),
    message: { id, role: 'assistant', content: [{ type: 'text', text: 'SECRET TEXT of the session' }], usage },
    ...extra,
  })}\n`
const use = (input, output, read = 0, made = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: made,
})

// A made-up home: a plan with two projects, their clones folder, and the
// folder the transcripts are filed in by the clone folder's name.
const world = async t => {
  const home = await mkdtemp(join(tmpdir(), 'dashboard-usage-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const clones = join(home, 'clones')
  const transcripts = join(home, 'transcripts')
  const out = join(home, 'out')
  const plan = join(home, 'plan.json')
  await mkdir(transcripts, { recursive: true })
  await writeFile(
    plan,
    JSON.stringify({ owner: 'o', clones, projects: [{ repo: 'alpha', steps: [] }, { repo: 'beta', steps: [] }, { repo: '..', steps: [] }] }),
  )
  const folder = async (repo, tail = '') => {
    const path = join(transcripts, slugOf(join(clones, repo)) + tail)
    await mkdir(path, { recursive: true })
    return path
  }
  const run = (extra = []) =>
    spawnSync(process.execPath, [SCRIPT, '--plan', plan, '--transcripts', transcripts, '--out', out, ...extra], {
      encoding: 'utf8',
    })
  const usage = async repo => JSON.parse(await readFile(join(out, repo, 'usage.json'), 'utf8'))

  return { home, out, folder, run, usage }
}

test('a folder name is the path with everything but letters and digits turned into dashes', () => {
  assert.equal(slugOf('C:\\Users\\alex\\src\\media-stack'), 'C--Users-alex-src-media-stack')
  assert.equal(slugOf('C:/Users/alex/src/a.b_c'), 'C--Users-alex-src-a-b-c')
})

test('token counts are summed between two times, and a bucket counts where it starts', () => {
  const buckets = [
    [T0, 10, 1, 100, 5],
    [T0 + BUCKET_MS, 20, 2, 200, 6],
    [T0 + 2 * BUCKET_MS, 40, 4, 400, 7],
  ]

  assert.deepEqual(tokensOf(buckets, T0, T0 + 2 * BUCKET_MS), { input: 30, output: 3, cacheRead: 300, cacheWrite: 11 })
  assert.deepEqual(tokensOf(buckets, null, null), { input: 70, output: 7, cacheRead: 700, cacheWrite: 18 })
  assert.deepEqual(tokensOf(buckets, T0 + 10 * BUCKET_MS, null), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
  // Anything that is no list of buckets counts as nothing.
  assert.deepEqual(tokensOf('x', null, null), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(tokensOf([[T0, 'a', 1, 1, 1], 7, [T0, 5, 1, 1, 1]], null, null), { input: 5, output: 1, cacheRead: 1, cacheWrite: 1 })
})

test("a project's counts come from every transcript filed under its clone folder, each answer once", async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  const tree = await w.folder('alpha', '--worktrees-fix-x')
  await mkdir(join(main, 'sub', 'agents'), { recursive: true })
  await writeFile(
    join(main, 's1.jsonl'),
    // The same answer is written once per piece of it; it counts once, with
    // the largest numbers it shows.
    answer('m1', T0 + 1000, use(10, 1, 100, 5)) +
      answer('m1', T0 + 2000, use(10, 7, 100, 5)) +
      `${JSON.stringify({ type: 'user', timestamp: new Date(T0).toISOString(), message: { content: 'hello' } })}\n` +
      'not json at all "usage"\n' +
      answer('m2', T0 + BUCKET_MS + 5, use(20, 2, 200, 0)),
  )
  await writeFile(join(main, 'sub', 'agents', 'a1.jsonl'), answer('m3', T0 + 3000, use(1, 1, 1, 1)))
  await writeFile(join(tree, 's2.jsonl'), answer('m4', T0 + 4000, use(100, 10, 0, 0)))
  // Not this project's: another project, and a folder that only starts alike.
  await writeFile(join(await w.folder('beta'), 'b.jsonl'), answer('m5', T0, use(5, 5, 5, 5)))
  await writeFile(join(await w.folder('alpha-other'), 'x.jsonl'), answer('m6', T0, use(999, 999, 999, 999)))

  const first = w.run()
  assert.equal(first.status, 0, first.stderr)

  const alpha = await w.usage('alpha')
  assert.deepEqual(alpha.buckets, [
    [T0, 111, 18, 101, 6],
    [T0 + BUCKET_MS, 20, 2, 200, 0],
  ])
  assert.deepEqual((await w.usage('beta')).buckets, [[T0, 5, 5, 5, 5]])
  // Only counts are written, and nothing for a name that is no folder name.
  const written = (await readFile(join(w.out, 'alpha', 'usage.json'), 'utf8')) + first.stdout
  assert.equal(written.includes('SECRET'), false)
  await assert.rejects(readFile(join(w.out, '..', 'usage.json'), 'utf8'))
  await assert.rejects(readFile(join(w.home, 'usage.json'), 'utf8'))
})

test('a second run adds only what was written since, also a line that was cut off the first time', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  const file = join(main, 's1.jsonl')
  const whole = answer('m2', T0 + 2000, use(20, 2, 0, 0))
  await writeFile(file, answer('m1', T0 + 1000, use(10, 1, 0, 0)) + whole.slice(0, 40))

  assert.equal(w.run().status, 0)
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 10, 1, 0, 0]])
  // Nothing new: nothing is counted twice.
  assert.equal(w.run().status, 0)
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 10, 1, 0, 0]])

  // The cut line is finished, a further piece of an answer that was already
  // counted arrives with a larger number, and a new answer follows.
  await appendFile(file, whole.slice(40) + answer('m2', T0 + 2500, use(20, 9, 0, 0)) + answer('m3', T0 + 3000, use(1, 1, 0, 0)))
  assert.equal(w.run().status, 0)
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 31, 11, 0, 0]])

  // A file that became shorter was written anew: it is read from its start,
  // and what it held before is not counted a second time.
  await writeFile(file, answer('m1', T0 + 1000, use(10, 1, 0, 0)))
  assert.equal(w.run().status, 0)
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 31, 11, 0, 0]])
})

test('a run that is out of time saves where it is, and the next one goes on from there', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  for (let index = 0; index < 5; index += 1) {
    await writeFile(join(main, `s${index}.jsonl`), answer(`m${index}`, T0 + index, use(1, 1, 0, 0)))
  }

  // No time at all: one file at most is read per run.
  const first = w.run(['--budget-ms', '0'])
  assert.equal(first.status, 0)
  assert.match(first.stdout, /partial/)
  const some = (await w.usage('alpha')).buckets[0]?.[1] ?? 0
  assert.ok(some >= 1 && some < 5, `counted ${some}`)

  for (let round = 0; round < 6; round += 1) w.run(['--budget-ms', '0'])
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 5, 5, 0, 0]])
})

const total = async (w, repo) => tokensOf((await w.usage(repo)).buckets, null, null)
const many = (from, count, prefix = 'm') =>
  Array.from({ length: count }, (_, index) => answer(`${prefix}${from + index}`, T0 + index, use(1, 1, 0, 0))).join('')

test('answers copied into another transcript count once, however many there are', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  await writeFile(join(main, 'a.jsonl'), many(0, 600))
  assert.equal(w.run().status, 0)

  // A forked or resumed session starts with a copy of the earlier lines.
  await writeFile(join(main, 'b.jsonl'), many(0, 600) + answer('new', T0, use(1, 1, 0, 0)))
  assert.equal(w.run().status, 0)
  assert.deepEqual(await total(w, 'alpha'), { input: 601, output: 601, cacheRead: 0, cacheWrite: 0 })

  // A file written anew with all it held is not counted again either.
  await writeFile(join(main, 'a.jsonl'), many(0, 599))
  assert.equal(w.run().status, 0)
  assert.deepEqual(await total(w, 'alpha'), { input: 601, output: 601, cacheRead: 0, cacheWrite: 0 })
})

test('a later piece of an answer adds only its difference, however much was read in between', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  await writeFile(join(main, 'a.jsonl'), answer('straddle', T0, use(10, 1, 100_000, 0)))
  await writeFile(join(main, 'b.jsonl'), many(0, 450, 'other'))
  assert.equal(w.run().status, 0)

  await appendFile(join(main, 'a.jsonl'), answer('straddle', T0 + 5, use(10, 6, 100_000, 0)))
  assert.equal(w.run().status, 0)
  assert.deepEqual(await total(w, 'alpha'), { input: 460, output: 456, cacheRead: 100_000, cacheWrite: 0 })
})

test('only as many answers are remembered as asked, the ones seen last', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  await writeFile(join(main, 'a.jsonl'), answer('old', T0, use(1, 1, 0, 0)) + answer('kept', T0, use(1, 1, 0, 0)))
  assert.equal(w.run(['--ids-kept', '2']).status, 0)
  // "old" is seen again, which makes it the newest; then two new ones push "kept" out.
  await appendFile(join(main, 'a.jsonl'), answer('old', T0, use(1, 2, 0, 0)) + answer('n1', T0, use(1, 1, 0, 0)))
  assert.equal(w.run(['--ids-kept', '2']).status, 0)
  await writeFile(join(main, 'b.jsonl'), answer('old', T0, use(1, 2, 0, 0)) + answer('kept', T0, use(1, 1, 0, 0)))
  assert.equal(w.run(['--ids-kept', '2']).status, 0)

  // "old" was still known (3 answers, 4 written); "kept" was forgotten and counts again.
  assert.deepEqual(await total(w, 'alpha'), { input: 4, output: 5, cacheRead: 0, cacheWrite: 0 })
})

test('the state is one file written whole; a damaged one stops that project and is not overwritten', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  await writeFile(join(main, 's1.jsonl'), many(0, 50, 'msg-PRIVATE-'))
  await writeFile(join(await w.folder('beta'), 'b.jsonl'), answer('b1', T0, use(2, 2, 0, 0)))
  assert.equal(w.run().status, 0)

  const statePath = join(w.out, 'alpha', 'usage-state.json')
  const state = await readFile(statePath, 'utf8')
  // Neither names of files or folders nor the answers' ids are kept as they are.
  for (const word of ['s1.jsonl', 'alpha', 'clones', 'PRIVATE', 'SECRET']) assert.equal(state.includes(word), false, word)
  assert.deepEqual((await readdir(join(w.out, 'alpha'))).sort(), ['usage-state.json', 'usage.json'])

  // usage.json is damaged: it is written again from the state, nothing is lost.
  await writeFile(join(w.out, 'alpha', 'usage.json'), '{"version":1,"updatedAt":1,"buckets":[[17')
  assert.equal(w.run().status, 0)
  assert.deepEqual(await total(w, 'alpha'), { input: 50, output: 50, cacheRead: 0, cacheWrite: 0 })

  // The state is damaged: the project is left alone, and the others go on.
  await writeFile(statePath, state.slice(0, 40))
  await appendFile(join(main, 's1.jsonl'), answer('later', T0, use(1, 1, 0, 0)))
  await appendFile(join(await w.folder('beta'), 'b.jsonl'), answer('b2', T0, use(2, 2, 0, 0)))
  const stopped = w.run()
  assert.equal(stopped.status, 0)
  assert.match(stopped.stdout, /usage alpha state unreadable/)
  assert.equal(await readFile(statePath, 'utf8'), state.slice(0, 40))
  assert.deepEqual(await total(w, 'alpha'), { input: 50, output: 50, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(await total(w, 'beta'), { input: 4, output: 4, cacheRead: 0, cacheWrite: 0 })
})

test('what a state holds that is no count is left out', async t => {
  const w = await world(t)
  await w.folder('alpha')
  await mkdir(join(w.out, 'alpha'), { recursive: true })
  await writeFile(
    join(w.out, 'alpha', 'usage-state.json'),
    JSON.stringify({ version: 2, files: { x: 'far' }, ids: [['h', 1], 7], buckets: [[T0, 1, 1, 1, 1], ['x', 1, 1, 1, 1], 7, [T0 + BUCKET_MS, 2, 2]] }),
  )

  assert.equal(w.run().status, 0)
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 1, 1, 1, 1]])
})

test('only one count runs at a time; a lock that was left behind is taken over', async t => {
  const w = await world(t)
  await writeFile(join(await w.folder('alpha'), 'a.jsonl'), answer('m1', T0, use(1, 1, 0, 0)))
  const lock = join(w.out, 'usage.lock')
  await mkdir(lock, { recursive: true })

  const busy = w.run()
  assert.equal(busy.status, 0)
  assert.match(busy.stdout, /usage busy/)
  await assert.rejects(readFile(join(w.out, 'alpha', 'usage.json'), 'utf8'))

  // Ten minutes old: the run that made it is gone.
  const old = new Date(Date.now() - 10 * 60_000)
  await utimes(lock, old, old)
  assert.equal(w.run().status, 0)
  assert.deepEqual(await total(w, 'alpha'), { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })
  await assert.rejects(stat(lock))
})

test('a line that is far too long is passed over, and what follows it counts', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  const long = `${JSON.stringify({ type: 'assistant', timestamp: new Date(T0).toISOString(), pad: 'x'.repeat(9 * 1024 * 1024), message: { id: 'big', usage: use(500, 500, 0, 0) } })}\n`
  await writeFile(join(main, 'a.jsonl'), answer('m1', T0, use(1, 1, 0, 0)) + long + answer('m2', T0, use(2, 2, 0, 0)))

  assert.equal(w.run().status, 0)
  assert.deepEqual(await total(w, 'alpha'), { input: 3, output: 3, cacheRead: 0, cacheWrite: 0 })
  // Read to its end: a second run finds nothing new.
  assert.match(w.run().stdout, /usage alpha files=0 /)
})

test('a project that cannot be written does not stop the others, and says so in one word', async t => {
  const w = await world(t)
  await writeFile(join(await w.folder('alpha'), 'a.jsonl'), answer('m1', T0, use(1, 1, 0, 0)))
  await writeFile(join(await w.folder('beta'), 'b.jsonl'), answer('m2', T0, use(2, 2, 0, 0)))
  await mkdir(w.out, { recursive: true })
  // Where alpha's folder should be stands a file.
  await writeFile(join(w.out, 'alpha'), 'in the way')

  const ran = w.run()
  assert.equal(ran.status, 0)
  assert.equal(ran.stderr, 'usage alpha failed\n')
  assert.deepEqual(await total(w, 'beta'), { input: 2, output: 2, cacheRead: 0, cacheWrite: 0 })
})

test('links are neither read through nor written through', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  const elsewhere = join(w.home, 'elsewhere')
  await mkdir(elsewhere, { recursive: true })
  await writeFile(join(elsewhere, 'x.jsonl'), answer('far', T0, use(900, 900, 0, 0)))
  await writeFile(join(main, 'a.jsonl'), answer('m1', T0, use(1, 1, 0, 0)))
  // A linked folder inside the transcripts, and beta's own folder as a link.
  symlinkSync(elsewhere, join(main, 'linked'), 'junction')
  await writeFile(join(await w.folder('beta'), 'b.jsonl'), answer('m2', T0, use(2, 2, 0, 0)))
  await mkdir(w.out, { recursive: true })
  const target = join(w.home, 'target')
  await mkdir(target)
  symlinkSync(target, join(w.out, 'beta'), 'junction')

  assert.equal(w.run().status, 0)
  assert.deepEqual(await total(w, 'alpha'), { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(await readdir(target), [])
})

test('the script also runs when it is started through a linked folder', async t => {
  const w = await world(t)
  await writeFile(join(await w.folder('alpha'), 'a.jsonl'), answer('m1', T0, use(1, 1, 0, 0)))
  const link = join(w.home, 'server-link')
  symlinkSync(dirname(SCRIPT), link, 'junction')

  const ran = spawnSync(process.execPath, [join(link, 'usage.mjs'), '--plan', join(w.home, 'plan.json'), '--transcripts', join(w.home, 'transcripts'), '--out', w.out], { encoding: 'utf8' })
  assert.equal(ran.status, 0, ran.stderr)
  assert.deepEqual(await total(w, 'alpha'), { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })
})

test('only answers of the model count, with whole numbers, from a sane time, down to four folders deep', async t => {
  const w = await world(t)
  const main = await w.folder('alpha')
  const deep = join(main, 'a', 'b', 'c', 'd')
  await mkdir(join(deep, 'e'), { recursive: true })
  await writeFile(join(deep, 'four.jsonl'), answer('deep4', T0, use(1, 1, 0, 0)))
  await writeFile(join(deep, 'e', 'five.jsonl'), answer('deep5', T0, use(700, 700, 0, 0)))
  await writeFile(
    join(main, 's.jsonl'),
    // What the user sent, with counts on it: no answer.
    answer('u1', T0, use(50, 50, 0, 0), { type: 'user' }) +
      // Counts that are no whole numbers above zero count as nothing.
      answer('odd', T0, { input_tokens: -5, output_tokens: 2.9, cache_read_input_tokens: 'many', cache_creation_input_tokens: null }) +
      // A time long before any of this was written, and one far ahead.
      answer('past', Date.parse('2001-01-01T00:00:00Z'), use(60, 60, 0, 0)) +
      answer('ahead', Date.now() + 3 * 24 * 60 * 60_000, use(70, 70, 0, 0)),
  )

  assert.equal(w.run().status, 0)
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 1, 3, 0, 0]])
})

test('a repo name that is no plain name is passed over, and the longest matching project gets a folder', async t => {
  const home = await mkdtemp(join(tmpdir(), 'dashboard-usage-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const clones = join(home, 'clones')
  const transcripts = join(home, 'transcripts')
  const out = join(home, 'out', 'projects')
  const names = ['alpha', 'alpha..x', 'a/../../b', 'a\\b', '', 'trailing.', 7]
  await writeFile(join(home, 'plan.json'), JSON.stringify({ owner: 'o', clones, projects: names.map(repo => ({ repo, steps: [] })) }))
  // "alpha..x" is filed under alpha's name plus two dashes and "x", as a worktree of alpha would be.
  const shared = join(transcripts, `${slugOf(join(clones, 'alpha'))}--x`)
  await mkdir(shared, { recursive: true })
  await writeFile(join(shared, 's.jsonl'), answer('m1', T0, use(3, 3, 0, 0)))

  const ran = spawnSync(process.execPath, [SCRIPT, '--plan', join(home, 'plan.json'), '--transcripts', transcripts, '--out', out], { encoding: 'utf8' })
  assert.equal(ran.status, 0, ran.stderr)
  assert.deepEqual((await readdir(out)).sort(), ['alpha', 'alpha..x'])
  assert.deepEqual((await readdir(join(home, 'out'))).sort(), ['projects'])
  assert.deepEqual(JSON.parse(await readFile(join(out, 'alpha', 'usage.json'), 'utf8')).buckets, [])
  assert.deepEqual(JSON.parse(await readFile(join(out, 'alpha..x', 'usage.json'), 'utf8')).buckets, [[T0, 3, 3, 0, 0]])
})

test('a run that is out of time leaves the later projects for the next run', async t => {
  const w = await world(t)
  await writeFile(join(await w.folder('alpha'), 'a.jsonl'), answer('m1', T0, use(1, 1, 0, 0)))
  await writeFile(join(await w.folder('beta'), 'b.jsonl'), answer('m2', T0, use(2, 2, 0, 0)))

  const first = w.run(['--budget-ms', '0'])
  assert.match(first.stdout, /usage alpha .*partial/)
  assert.equal(first.stdout.includes('usage beta'), false)
})

test('a plan that cannot be read, or a missing folder, ends with a word and no file', async t => {
  const w = await world(t)

  const noPlan = spawnSync(process.execPath, [SCRIPT, '--plan', join(w.home, 'none.json'), '--transcripts', w.home, '--out', w.out], { encoding: 'utf8' })
  assert.equal(noPlan.status, 1)
  assert.match(noPlan.stderr, /plan/)
  // No transcripts for a project yet: an empty list, not an error.
  assert.equal(w.run().status, 0)
  assert.deepEqual((await w.usage('alpha')).buckets, [])
})

test("the orchestrator's own sessions are counted under a name of their own, only when asked", async t => {
  const w = await world(t)
  // The orchestrator works in a folder of its own, outside the clones.
  const own = join(w.home, 'scratch', 'session-1')
  const filed = join(w.home, 'transcripts', slugOf(own))
  await mkdir(filed, { recursive: true })
  await writeFile(join(filed, 's.jsonl'), answer('o1', T0, use(1, 20, 300, 4)))
  await writeFile(join(await w.folder('alpha'), 'a.jsonl'), answer('a1', T0, use(5, 6, 7, 8)))

  // Not asked for: the projects only.
  assert.equal(w.run().status, 0)
  assert.deepEqual((await readdir(w.out)).sort(), ['alpha', 'beta'])

  const ran = w.run(['--own', own])
  assert.equal(ran.status, 0, ran.stderr)
  assert.match(ran.stdout, /usage _orchestrator files=1 /)
  assert.deepEqual((await w.usage(OWN_NAME)).buckets, [[T0, 1, 20, 300, 4]])
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 5, 6, 7, 8]])
})

test("a repo cannot take the orchestrator's name, and a project's folder is not counted twice", async t => {
  const home = await mkdtemp(join(tmpdir(), 'dashboard-usage-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const clones = join(home, 'clones')
  const transcripts = join(home, 'transcripts')
  const out = join(home, 'out')
  await writeFile(
    join(home, 'plan.json'),
    JSON.stringify({ owner: 'o', clones, projects: [{ repo: 'alpha', steps: [] }, { repo: OWN_NAME, steps: [] }] }),
  )
  for (const repo of ['alpha', OWN_NAME]) {
    const filed = join(transcripts, slugOf(join(clones, repo)))
    await mkdir(filed, { recursive: true })
    await writeFile(join(filed, 's.jsonl'), answer(`m-${repo}`, T0, use(2, 2, 2, 2)))
  }

  // The orchestrator's folder is alpha's clone here: alpha keeps its count.
  const ran = spawnSync(
    process.execPath,
    [SCRIPT, '--plan', join(home, 'plan.json'), '--transcripts', transcripts, '--out', out, '--own', join(clones, 'alpha')],
    { encoding: 'utf8' },
  )
  assert.equal(ran.status, 0, ran.stderr)
  assert.deepEqual(await readdir(out), ['alpha'])
})

test("the orchestrator's count takes its own folder only, and nothing a project already counts", async t => {
  const w = await world(t)
  const clones = join(w.home, 'clones')
  const transcripts = join(w.home, 'transcripts')
  const file = async (folder, id) => {
    await mkdir(join(transcripts, folder), { recursive: true })
    await writeFile(join(transcripts, folder, 's.jsonl'), answer(id, T0, use(1, 1, 1, 1)))
  }

  // A session that works inside a dot-folder of alpha's clone is filed like a
  // worktree of alpha: alpha counts it, and the orchestrator's count leaves it.
  const inside = join(clones, 'alpha', '.claude', 'worktrees', 'x')
  await file(slugOf(inside), 'in-alpha')
  const first = w.run(['--own', inside])
  assert.equal(first.status, 0, first.stderr)
  assert.deepEqual((await w.usage('alpha')).buckets, [[T0, 1, 1, 1, 1]])
  assert.deepEqual((await readdir(w.out)).sort(), ['alpha', 'beta'])

  // A folder that only starts like the orchestrator's is not the orchestrator's.
  const own = join(w.home, 'scratch')
  await file(slugOf(own), 'own')
  await file(`${slugOf(own)}--left-project`, 'other')
  const second = w.run(['--own', own])
  assert.equal(second.status, 0, second.stderr)
  assert.deepEqual((await w.usage(OWN_NAME)).buckets, [[T0, 1, 1, 1, 1]])

  // Once the folder is a project's, what was counted for the orchestrator
  // shows nothing any more: the project counts those sessions now.
  const third = w.run(['--own', join(clones, 'alpha')])
  assert.equal(third.status, 0, third.stderr)
  assert.deepEqual((await w.usage(OWN_NAME)).buckets, [])
})

test("the reserved name is refused in any case of letters, and the mod's name for it is the same", async t => {
  const home = await mkdtemp(join(tmpdir(), 'dashboard-usage-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const clones = join(home, 'clones')
  const out = join(home, 'out')
  await writeFile(
    join(home, 'plan.json'),
    JSON.stringify({ owner: 'o', clones, projects: [{ repo: '_Orchestrator', steps: [] }, { repo: 'alpha', steps: [] }] }),
  )
  await mkdir(join(home, 'transcripts'), { recursive: true })

  const ran = spawnSync(process.execPath, [SCRIPT, '--plan', join(home, 'plan.json'), '--transcripts', join(home, 'transcripts'), '--out', out], { encoding: 'utf8' })
  assert.equal(ran.status, 0, ran.stderr)
  assert.deepEqual(await readdir(out), ['alpha'])

  // hooks/files.ts reads the folder this program writes: one name for both.
  const mod = await readFile(fileURLToPath(new URL('../hooks/files.ts', import.meta.url)), 'utf8')
  assert.ok(mod.includes(`export const OWN_DIR = '${OWN_NAME}'`))
})
