// Counts the tokens each project's sessions used, for the numbers in the
// project window. The app files every session's transcript under a folder
// named after the folder the session worked in; each answer of the model in
// it carries its token counts and a time. This script adds those counts up
// in five-minute buckets and writes them to <out>/<repo>/usage.json. From a
// transcript it takes nothing but the counts, the time and the answer's id,
// and it keeps the id and the file's name only as a hash: no text of a
// session, and no name from this PC, leaves the transcripts.
//
//   node usage.mjs --plan <plan.json> --transcripts <folder> --out <projects folder> [--own <folder>] [--budget-ms <n>]
//
// With --own, the sessions that work in that folder (the orchestrator's) are
// counted too, into <out>/_orchestrator.
//
// It reads only what was added since its last run, and stops after its time
// budget with what it has, so the next run goes on from there. What it knows
// is one file per project, <out>/<repo>/usage-state.json: how far each
// transcript was read, what each answer was counted with, and the buckets.
// usage.json is written from it. Both are written whole and then moved into
// place, and a state that cannot be read stops that project instead of
// starting it from zero. One run at a time: a second one finds the lock
// folder <out>/usage.lock and leaves.

import { createHash } from 'node:crypto'
import { createReadStream, realpathSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const BUCKET_MS = 300_000
// The folder the orchestrator's own tokens are counted into (--own). A repo
// of this name, in any case of letters (Windows folders make no difference),
// is passed over, so no project of the plan counts into it.
export const OWN_NAME = '_orchestrator'
const DEFAULT_BUDGET_MS = 60_000
const STATE_VERSION = 2
// How deep transcript files lie under a project's folder (subagents have
// their own, a few folders down).
const MAX_DEPTH = 4
// A longer line is no answer worth its memory; it is passed over.
const MAX_LINE_BYTES = 8 * 1024 * 1024
// The answers whose counts are remembered, the ones seen last. An answer is
// written in pieces, and copied into the transcript of a forked or resumed
// session: only what a line adds to what is remembered is counted.
const DEFAULT_IDS_KEPT = 200_000
// About three months of buckets in use around the clock.
const MAX_BUCKETS = 30_000
// A lock older than this was left behind by a run that was ended.
const LOCK_STALE_MS = 5 * 60_000
// No answer is older than this, or lies more than a day ahead.
const EARLIEST = Date.parse('2020-01-01T00:00:00Z')
const AHEAD_MS = 24 * 60 * 60_000

// The app's name for a folder: everything but letters and digits is a dash.
export const slugOf = path => path.replace(/[^A-Za-z0-9]/g, '-')

const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const count = value => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0)
const isCount = value => Number.isFinite(value) && value >= 0
const isBucket = one => Array.isArray(one) && one.length === 5 && one.every(isCount)
const hashOf = text => createHash('sha256').update(text).digest('hex').slice(0, 16)

// The tokens in the buckets that start at `from` or later and before `to`;
// null leaves that side open. Anything that is no bucket counts as nothing.
export const tokensOf = (buckets, from, to) => {
  const sum = { ...ZERO }
  for (const one of Array.isArray(buckets) ? buckets : []) {
    if (!Array.isArray(one) || one.length < 5 || !one.every(Number.isFinite)) continue

    const [at, input, output, cacheRead, cacheWrite] = one
    if ((from !== null && at < from) || (to !== null && at >= to)) continue

    sum.input += input
    sum.output += output
    sum.cacheRead += cacheRead
    sum.cacheWrite += cacheWrite
  }

  return sum
}

const option = name => {
  const at = process.argv.indexOf(name)

  return at === -1 ? undefined : process.argv[at + 1]
}

// Writes a file whole beside its place and moves it there, so a reader, or
// a run that is ended half way, never finds half a file. Another program
// reading the file can hold the move up for a moment on Windows.
const replaceFile = async (path, text) => {
  const beside = `${path}.new`
  await writeFile(beside, text)
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(beside, path)

      return
    } catch (error) {
      if (attempt >= 5) {
        await unlink(beside).catch(() => {})
        throw error
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
}

// Every transcript file under `dir`, as paths relative to `base`.
const transcriptsIn = async (dir, base, depth = 0) => {
  let entries = []
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const found = []
  for (const entry of entries) {
    // Only real files and folders: a link could point anywhere on the disk.
    if (entry.isSymbolicLink()) continue

    const path = join(dir, entry.name)
    if (entry.isDirectory() && depth < MAX_DEPTH) found.push(...(await transcriptsIn(path, base, depth + 1)))
    if (entry.isFile() && entry.name.endsWith('.jsonl')) found.push(path.slice(base.length + 1))
  }

  return found
}

// Reads one transcript from `offset` to its last complete line and hands
// each line to `onLine`. Returns the position after that line: a line that
// is still being written is left for the next run. A line's pieces are
// joined once, when its end is found, and a line over the limit is passed
// over without being kept.
const readFrom = (path, offset, onLine) =>
  new Promise(resolve => {
    let pieces = []
    let size = 0
    let position = offset
    const stream = createReadStream(path, { start: offset })
    stream.on('data', chunk => {
      let from = 0
      for (;;) {
        const at = chunk.indexOf(10, from)
        if (at === -1) break

        const last = chunk.subarray(from, at)
        if (size + last.length <= MAX_LINE_BYTES) {
          onLine((pieces.length === 0 ? last : Buffer.concat([...pieces, last])).toString('utf8'))
        }
        position += size + last.length + 1
        pieces = []
        size = 0
        from = at + 1
      }
      const rest = chunk.subarray(from)
      size += rest.length
      if (size > MAX_LINE_BYTES) pieces = []
      else if (rest.length > 0) pieces.push(rest)
    })
    stream.on('error', () => resolve(position))
    stream.on('end', () => resolve(position))
  })

// The counts of one line, or null when it is no answer with counts. Only
// the id, the time and the four numbers are taken from the line.
const usageOf = (line, now) => {
  if (!line.includes('"usage"')) return null

  let value
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  const message = value?.message
  const usage = message?.usage
  const at = Date.parse(value?.timestamp)
  if (value?.type !== 'assistant' || typeof usage !== 'object' || usage === null) return null
  if (!Number.isFinite(at) || at < EARLIEST || at > now + AHEAD_MS) return null

  return {
    // Kept as a hash: an id is whatever the line says it is.
    id: typeof message.id === 'string' && message.id !== '' ? hashOf(message.id) : null,
    at,
    counts: [
      count(usage.input_tokens),
      count(usage.output_tokens),
      count(usage.cache_read_input_tokens),
      count(usage.cache_creation_input_tokens),
    ],
  }
}

// A repo name becomes part of a path here, so it must be a plain name.
const isPlainName = repo =>
  typeof repo === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(repo) && !/^\.+$|[. ]$/.test(repo)

// What a project's state file holds, checked: null when the file is there
// but cannot be used, so that nothing is counted on top of a guess.
const loadState = async path => {
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    return error?.code === 'ENOENT' ? { files: {}, ids: new Map(), buckets: new Map() } : null
  }
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || value.version !== STATE_VERSION) return null

  const files = typeof value.files === 'object' && value.files !== null ? value.files : {}

  return {
    files: Object.fromEntries(Object.entries(files).filter(([, at]) => Number.isInteger(at) && at >= 0)),
    ids: new Map(
      (Array.isArray(value.ids) ? value.ids : [])
        .filter(one => Array.isArray(one) && one.length === 5 && typeof one[0] === 'string' && one.slice(1).every(isCount))
        .map(one => [one[0], one.slice(1)]),
    ),
    buckets: new Map(
      (Array.isArray(value.buckets) ? value.buckets : []).filter(isBucket).map(one => [one[0], one.slice(1)]),
    ),
  }
}

// The transcript folders of one project: its clone's own, and those of its
// worktrees, which the app names with the same start and two dashes. A
// folder that also fits a longer name of another project is that one's.
const fits = (name, one) => name === one || name.startsWith(`${one}--`)
const foldersOf = (slug, slugs, names) =>
  names.filter(name => fits(name, slug) && !slugs.some(other => other.length > slug.length && fits(name, other)))

// `slug` is the name the app files the project's transcripts under. The
// orchestrator's own count (`isOwn`) takes that one folder only: a folder
// that merely starts the same is some other session's.
const countProject = async (repo, slug, slugs, transcripts, out, isOver, idsKept, now, isOwn = false) => {
  const dir = join(out, repo)
  // Never through a link: the two files belong into the projects folder.
  const isLink = await lstat(dir).then(
    found => found.isSymbolicLink(),
    () => false,
  )
  if (isLink) return { skipped: 'skipped' }

  await mkdir(dir, { recursive: true })
  const statePath = join(dir, 'usage-state.json')
  const usagePath = join(dir, 'usage.json')
  const state = await loadState(statePath)
  if (state === null) return { skipped: 'state unreadable' }

  let names = null
  try {
    names = (await readdir(transcripts, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && !entry.isSymbolicLink())
      .map(entry => entry.name)
  } catch {
    // No transcripts folder: nothing to count, and nothing to forget.
  }
  const offsets = state.files
  const seen = new Set()
  let files = 0
  let read = 0
  let isPartial = false
  let isChanged = false
  const folders = isOwn ? (names ?? []).filter(name => name === slug) : foldersOf(slug, slugs, names ?? [])
  for (const folder of folders) {
    for (const name of await transcriptsIn(join(transcripts, folder), join(transcripts, folder))) {
      if (isPartial) break

      // A hash of where the file lies; the state names no folder or file.
      const key = hashOf(`${folder}/${name.replace(/\\/g, '/')}`)
      seen.add(key)
      const path = join(transcripts, folder, name)
      let size = 0
      try {
        size = (await stat(path)).size
      } catch {
        continue
      }
      // A file that became shorter was written anew and is read from its
      // start; what it held before is still remembered by its answers.
      const before = Number.isInteger(offsets[key]) && offsets[key] <= size ? offsets[key] : 0
      if (before === size) continue

      const after = await readFrom(path, before, line => {
        const found = usageOf(line, now)
        if (found === null) return

        const had = found.id === null ? [0, 0, 0, 0] : (state.ids.get(found.id) ?? [0, 0, 0, 0])
        const add = found.counts.map((value, index) => Math.max(0, value - had[index]))
        if (found.id !== null) {
          // Set anew, so the answers seen last are the ones that are kept.
          state.ids.delete(found.id)
          state.ids.set(found.id, found.counts.map((value, index) => Math.max(value, had[index])))
        }
        if (add.every(value => value === 0)) return

        const start = Math.floor(found.at / BUCKET_MS) * BUCKET_MS
        const sum = state.buckets.get(start) ?? [0, 0, 0, 0]
        state.buckets.set(start, sum.map((value, index) => value + add[index]))
      })
      offsets[key] = after
      isChanged = true
      files += 1
      read += after - before
      if (isOver()) isPartial = true
    }
    if (isPartial) break
  }
  // A transcript that is gone needs no position any more. Only after a
  // run that saw every file, or one that is merely unread would be dropped.
  if (names !== null && !isPartial) {
    for (const key of Object.keys(offsets)) {
      if (seen.has(key)) continue

      delete offsets[key]
      isChanged = true
    }
  }

  const sorted = [...state.buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(-MAX_BUCKETS)
    .map(([at, sum]) => [at, ...sum])
  const stateExists = await stat(statePath).then(
    () => true,
    () => false,
  )
  if (isChanged || !stateExists) {
    const ids = [...state.ids.entries()].slice(-idsKept).map(([id, counts]) => [id, ...counts])
    await replaceFile(statePath, `${JSON.stringify({ version: STATE_VERSION, files: offsets, ids, buckets: sorted })}\n`)
  }
  // The state is what counts. usage.json is written from it whenever it
  // says something else, also after a run that was ended between the two.
  const shown = await readFile(usagePath, 'utf8').then(
    text => {
      try {
        return JSON.stringify(JSON.parse(text)?.buckets)
      } catch {
        return null
      }
    },
    () => null,
  )
  if (shown !== JSON.stringify(sorted)) {
    await replaceFile(usagePath, `${JSON.stringify({ version: 1, updatedAt: now, buckets: sorted })}\n`)
  }

  return { files, read, buckets: sorted.length, isPartial }
}

// One run at a time. Returns false when another run holds the lock.
// The orchestrator's folder is counted by a project now. What was counted
// for the orchestrator before would be the same sessions a second time, so
// its usage.json shows nothing; never through a link, and best effort.
const emptyOwn = async (out, now) => {
  const dir = join(out, OWN_NAME)
  const path = join(dir, 'usage.json')
  try {
    if ((await lstat(dir)).isSymbolicLink()) return
    if (JSON.parse(await readFile(path, 'utf8'))?.buckets?.length === 0) return

    await replaceFile(path, `${JSON.stringify({ version: 1, updatedAt: now, buckets: [] })}\n`)
  } catch {
    // Nothing was counted for it, or it cannot be read: nothing to empty.
  }
}

const takeLock = async lock => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await mkdir(lock)

      return true
    } catch {
      const age = await stat(lock).then(
        found => Date.now() - found.mtimeMs,
        () => 0,
      )
      if (age < LOCK_STALE_MS) return false

      await rmdir(lock).catch(() => {})
    }
  }

  return false
}

const main = async () => {
  const planPath = option('--plan')
  const transcripts = option('--transcripts')
  const out = option('--out')
  // The folder the orchestrator's session works in; without it only the
  // projects are counted.
  const own = option('--own')
  const budget = Number(option('--budget-ms') ?? DEFAULT_BUDGET_MS)
  // For the tests: how many answers a project remembers.
  const kept = Number(option('--ids-kept') ?? DEFAULT_IDS_KEPT)
  let plan = null
  try {
    plan = JSON.parse(await readFile(planPath ?? '', 'utf8'))
  } catch {
    // Said below.
  }
  if (plan === null || typeof plan.clones !== 'string' || !Array.isArray(plan.projects)) {
    process.stderr.write('usage: the plan could not be read\n')
    process.exit(1)
  }
  if (typeof transcripts !== 'string' || typeof out !== 'string') {
    process.stderr.write('usage: --transcripts and --out are needed\n')
    process.exit(1)
  }
  await mkdir(out, { recursive: true })
  const lock = join(out, 'usage.lock')
  if (!(await takeLock(lock))) {
    process.stdout.write('usage busy\n')

    return
  }
  try {
    const startedAt = Date.now()
    const isOver = () => Date.now() - startedAt >= (Number.isFinite(budget) ? budget : DEFAULT_BUDGET_MS)
    const repos = plan.projects
      .map(project => project?.repo)
      .filter(repo => isPlainName(repo) && repo.toLowerCase() !== OWN_NAME)
    const slugs = repos.map(repo => slugOf(join(plan.clones, repo)))
    // The orchestrator's own folder comes last, and only when no project
    // counts it: a clone, or a folder inside one, is that project's already.
    const ownSlug = typeof own === 'string' && own !== '' ? slugOf(own) : null
    const isProjects = ownSlug !== null && slugs.some(slug => fits(ownSlug, slug))
    if (isProjects) await emptyOwn(out, startedAt)
    const jobs = [
      ...repos.map((repo, index) => [repo, slugs[index]]),
      ...(ownSlug === null || isProjects ? [] : [[OWN_NAME, ownSlug]]),
    ]
    for (const [repo, slug] of jobs) {
      let done
      try {
        done = await countProject(
          repo,
          slug,
          slugs,
          transcripts,
          out,
          isOver,
          Number.isInteger(kept) && kept > 0 ? kept : DEFAULT_IDS_KEPT,
          startedAt,
          repo === OWN_NAME,
        )
      } catch {
        // One word and no more: an error's own text can name paths.
        process.stderr.write(`usage ${repo} failed\n`)
        continue
      }
      if (done.skipped !== undefined) {
        process.stdout.write(`usage ${repo} ${done.skipped}\n`)
        continue
      }
      process.stdout.write(
        `usage ${repo} files=${done.files} read=${done.read} buckets=${done.buckets}${done.isPartial ? ' partial' : ''}\n`,
      )
      if (done.isPartial) break
    }
  } finally {
    await rmdir(lock).catch(() => {})
  }
}

// Only when started as a program, not when a test imports the helpers. The
// real paths are compared, so a start through a linked folder counts too.
const isProgram = () => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}
if (isProgram()) await main()
