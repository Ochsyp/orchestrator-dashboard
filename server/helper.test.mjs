// Run with: node --test server/helper.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { cpuPercent, newestAnswers } from './helper.mjs'

const HELPER = fileURLToPath(new URL('./helper.mjs', import.meta.url))

// Starts a helper on a free port and collects the lines it prints.
const start = (extra = [], env = {}) => {
  const child = spawn(process.execPath, [HELPER, '--port', '0', '--every-ms', '300', ...extra], {
    env: { ...process.env, ...env },
  })
  const lines = []
  let rest = ''
  child.stdout.on('data', chunk => {
    const parts = (rest + chunk).split('\n')
    rest = parts.pop() ?? ''
    lines.push(...parts)
  })
  const line = async (pattern, waitMs = 5000) => {
    const until = Date.now() + waitMs
    while (Date.now() < until) {
      const found = lines.find(one => pattern.test(one))
      if (found) return found
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error(`no line matching ${pattern}; got ${JSON.stringify(lines)}`)
  }
  const exit = new Promise(resolve => child.on('exit', code => resolve(code)))

  return { child, line, exit }
}

const ask = (port, { method = 'GET', path = '/', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, method, path, headers },
      response => {
        let text = ''
        response.on('data', chunk => (text += chunk))
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, text }),
        )
      },
    )
    request.on('error', reject)
    request.end(body)
  })

const ready = async helper => {
  // The first line the helper prints.
  const [, port, token] = (await helper.line(/^ready \d+ [0-9a-f]{32}$/)).split(' ')

  return { port: Number(port), token }
}

test('CPU load is the share of time the processors were not idle', () => {
  const before = [{ idle: 100, total: 200 }, { idle: 300, total: 400 }]
  const after = [{ idle: 150, total: 300 }, { idle: 400, total: 500 }]

  // 200 more ticks in total, 150 of them idle: a quarter was work.
  assert.equal(cpuPercent(before, after), 25)
  assert.equal(cpuPercent(before, before), 0)
})

test('the helper serves the page and the board, and only takes a board with its token', async t => {
  const helper = start()
  t.after(() => helper.child.kill())
  const { port, token } = await ready(helper)
  const view = { isLoading: false, tiles: [{ label: 'CPU load', value: '60%' }] }

  const page = await ask(port)
  assert.equal(page.status, 200)
  assert.match(page.headers['content-type'], /^text\/html/)
  assert.match(page.text, /<title>Dashboard<\/title>/)

  const empty = JSON.parse((await ask(port, { path: '/board' })).text)
  assert.equal(empty.view, null)

  const refused = await ask(port, { method: 'POST', path: '/board', body: JSON.stringify(view) })
  assert.equal(refused.status, 403)

  const taken = await ask(port, {
    method: 'POST',
    path: '/board',
    headers: { 'x-dashboard-token': token },
    body: JSON.stringify(view),
  })
  assert.equal(taken.status, 204)

  const board = await ask(port, { path: '/board' })
  assert.equal(board.headers['cache-control'], 'no-store')
  assert.deepEqual(JSON.parse(board.text).view, view)
  assert.equal(typeof JSON.parse(board.text).sentAt, 'number')
})

test('a click on the page reaches the mod only with the action token from the board', async t => {
  const helper = start()
  t.after(() => helper.child.kill())
  const { port, token } = await ready(helper)
  const { actionToken } = JSON.parse((await ask(port, { path: '/board' })).text)
  const post = (headers, body) => ask(port, { method: 'POST', path: '/action', headers, body })
  // Sent with line breaks on purpose: it must still arrive as one line.
  const action = '{\n  "type": "answer",\n  "id": "d1",\n  "answer": "Yes"\n}'

  assert.match(actionToken, /^[0-9a-f]{32}$/)
  assert.notEqual(actionToken, token)
  assert.equal((await post({}, action)).status, 403)
  assert.equal((await post({ 'x-dashboard-action': token }, action)).status, 403)
  assert.equal((await post({ 'x-dashboard-action': actionToken }, '{')).status, 400)
  assert.equal(
    (await post({ 'x-dashboard-action': actionToken }, JSON.stringify({ x: 'y'.repeat(40_001) })))
      .status,
    400,
  )

  assert.equal((await post({ 'x-dashboard-action': actionToken }, action)).status, 204)
  assert.equal(
    await helper.line(/^action /),
    'action {"type":"answer","id":"d1","answer":"Yes"}',
  )
})

test('the longest answer a click may carry gets through, whatever characters it holds', async t => {
  const helper = start()
  t.after(() => helper.child.kill())
  const { port } = await ready(helper)
  const { actionToken } = JSON.parse((await ask(port, { path: '/board' })).text)
  // A step's answer may be 4,000 characters (hooks/actions.ts, MAX_STEP_ANSWER).
  // Pasted terminal output holds box drawing, check marks, quotes and escape
  // codes. In JSON an escape code or a lone surrogate takes six bytes (\u001b),
  // the most any one character takes.
  const answers = [
    '\u001b'.repeat(4000),
    `${'─│✔✘"\\'.repeat(666)}─│✔✘`,
    '\ud800'.repeat(4000),
  ]
  for (const [index, answer] of answers.entries()) {
    assert.equal(answer.length, 4000)
    const action = { type: 'step', checklist: `c${index}`.padEnd(40, 'c'), step: 99, action: 'done', answer }
    const body = JSON.stringify(action)
    assert.ok(Buffer.byteLength(body) > 10_000)

    const sent = await ask(port, {
      method: 'POST',
      path: '/action',
      headers: { 'x-dashboard-action': actionToken },
      body,
    })
    assert.equal(sent.status, 204)
    const line = await helper.line(new RegExp(`^action .*"checklist":"c${index}c`))
    assert.deepEqual(JSON.parse(line.slice('action '.length)), action)
  }
})

test('Copy puts a command on the clipboard through the helper, with the action token only', async t => {
  // A stand-in for clip.exe: it writes what it is given to a file.
  const taken = join(tmpdir(), `dashboard-copy-${process.pid}-${Date.now()}.txt`)
  const standIn = [
    process.execPath,
    '-e',
    "let s='';process.stdin.on('data',d=>{s+=d}).on('end',()=>require('fs').writeFileSync(process.argv[1],s))",
    taken,
  ]
  const helper = start(['--clip', JSON.stringify(standIn)])
  t.after(() => helper.child.kill())
  t.after(() => rm(taken, { force: true }))
  const { port } = await ready(helper)
  const { actionToken } = JSON.parse((await ask(port, { path: '/board' })).text)
  const copy = (text, headers = { 'x-dashboard-action': actionToken }) =>
    ask(port, { method: 'POST', path: '/copy', headers, body: JSON.stringify({ text }) })
  const command = 'sudo git -C /opt/tool fetch --tags origin && echo "done $?"'

  assert.equal((await copy(command)).status, 204)
  // Exactly the text: no line break added, so pasting never runs it by itself.
  assert.equal(await readFile(taken, 'utf8'), command)
  assert.equal((await copy(command, {})).status, 403)
  assert.equal((await ask(port, { path: '/copy' })).status, 405)
  // One line of plain characters, as a command is; nothing else is copied.
  // A carriage return would run a pasted line by itself; a tab or a control
  // character has no place in a command either.
  for (const bad of ['', 'two\nlines', 'run\rme', 'a\tb', 'x\u007f', 'café', 'x'.repeat(2001), 7]) {
    assert.equal((await copy(bad)).status, 400)
  }
})

test('Copy says so when the clip program is missing, fails, or never ends', async t => {
  const code = script => [process.execPath, '-e', script]
  const cases = [
    ['no-such-program-for-the-dashboard'],
    code('process.stdin.resume();process.stdin.on("end",()=>process.exit(3))'),
    // Never ends: the helper ends it and answers within its limit.
    code('setInterval(()=>{},1000)'),
    'not a list',
  ]
  for (const standIn of cases) {
    const helper = start(['--clip', typeof standIn === 'string' ? standIn : JSON.stringify(standIn)])
    t.after(() => helper.child.kill())
    const { port } = await ready(helper)
    const { actionToken } = JSON.parse((await ask(port, { path: '/board' })).text)
    const asked = Date.now()

    const answer = await ask(port, {
      method: 'POST', path: '/copy', headers: { 'x-dashboard-action': actionToken }, body: '{"text":"dir"}',
    })
    assert.equal(answer.status, 500)
    assert.ok(Date.now() - asked < 5000)
    // The helper itself goes on answering.
    assert.equal((await ask(port, { path: '/board' })).status, 200)
    helper.child.kill()
  }
})

test('the environment cannot name the program Copy runs', async t => {
  const taken = join(tmpdir(), `dashboard-copy-env-${process.pid}-${Date.now()}.txt`)
  const standIn = [process.execPath, '-e', "require('fs').writeFileSync(process.argv[1],'ran')", taken]
  // With a stand-in on the command line that copies nothing, the one from
  // the environment must not run instead.
  const helper = start(['--clip', 'null'], { DASHBOARD_CLIP: JSON.stringify(standIn) })
  t.after(() => helper.child.kill())
  t.after(() => rm(taken, { force: true }))
  const { port } = await ready(helper)
  const { actionToken } = JSON.parse((await ask(port, { path: '/board' })).text)

  const answer = await ask(port, {
    method: 'POST', path: '/copy', headers: { 'x-dashboard-action': actionToken }, body: '{"text":"dir"}',
  })
  assert.equal(answer.status, 500)
  await assert.rejects(readFile(taken, 'utf8'))
})

test('no other website can frame the page, and no answer is sniffed for another type', async t => {
  const helper = start()
  t.after(() => helper.child.kill())
  const { port } = await ready(helper)

  const page = await ask(port)
  const policy = page.headers['content-security-policy']
  assert.match(policy, /(^|;\s*)frame-ancestors 'none'(;|$)/)
  assert.match(policy, /(^|;\s*)default-src 'none'(;|$)/)
  // Every answer, the page's and the others', refuses framing and sniffing.
  for (const answer of [page, await ask(port, { path: '/board' }), await ask(port, { path: '/nope' })]) {
    assert.equal(answer.headers['x-frame-options'], 'DENY')
    assert.equal(answer.headers['x-content-type-options'], 'nosniff')
  }
})

test('a page file that cannot be read gets a 500 in plain words, and the helper goes on', async t => {
  // Missing here; a locked file fails the same read.
  const helper = start(['--page', join(tmpdir(), `dashboard-no-page-${process.pid}-${Date.now()}.html`)])
  t.after(() => helper.child.kill())
  const { port } = await ready(helper)

  const page = await ask(port)
  assert.equal(page.status, 500)
  // The browser shows a plain sentence instead of its own blank error.
  assert.equal(page.headers['content-type'], 'text/plain; charset=utf-8')
  assert.equal(page.text, 'The dashboard page could not be read. Reload in a moment.')
  assert.equal((await ask(port, { path: '/board' })).status, 200)
  assert.equal(helper.child.exitCode, null)
})

test('a token of another length, or of the right length but wrong, is refused', async t => {
  const helper = start()
  t.after(() => helper.child.kill())
  const { port, token } = await ready(helper)
  const { actionToken } = JSON.parse((await ask(port, { path: '/board' })).text)
  const wrong = value => `${value.slice(0, -1)}${value.endsWith('0') ? '1' : '0'}`
  const board = headers => ask(port, { method: 'POST', path: '/board', headers, body: '{}' })
  const click = headers => ask(port, { method: 'POST', path: '/action', headers, body: '{"type":"x"}' })

  for (const bad of ['', 'x', wrong(token), `${token}0`, 'é'.repeat(32)]) {
    assert.equal((await board({ 'x-dashboard-token': bad })).status, 403)
  }
  for (const bad of ['', 'x', wrong(actionToken), `${actionToken}0`]) {
    assert.equal((await click({ 'x-dashboard-action': bad })).status, 403)
  }
  assert.equal((await board({ 'x-dashboard-token': token })).status, 204)
  assert.equal((await click({ 'x-dashboard-action': actionToken })).status, 204)
})

test('requests that are not for this PC, or make no sense, are refused', async t => {
  const helper = start()
  t.after(() => helper.child.kill())
  const { port, token } = await ready(helper)
  const withToken = { 'x-dashboard-token': token }

  assert.equal((await ask(port, { headers: { host: 'evil.example' } })).status, 403)
  assert.equal((await ask(port, { path: '/nope' })).status, 404)
  assert.equal((await ask(port, { method: 'DELETE', path: '/board' })).status, 405)
  assert.equal(
    (await ask(port, { method: 'POST', path: '/board', headers: withToken, body: '{' })).status,
    400,
  )
})

test('the helper prints PC readings as free KB, total KB and CPU percent', async t => {
  const helper = start()
  t.after(() => helper.child.kill())
  await ready(helper)

  const [, free, total, cpu] = /^pc (\d+)\|(\d+)\|(\d+)$/.exec(await helper.line(/^pc /))

  assert.ok(Number(total) > 1_000_000, 'total memory is at least 1 GB in KB')
  assert.ok(Number(free) > 0 && Number(free) <= Number(total))
  assert.ok(Number(cpu) >= 0 && Number(cpu) <= 100)
})

test('a second helper on a taken port says busy and leaves', async t => {
  const first = start()
  t.after(() => first.child.kill())
  const { port } = await ready(first)
  const second = spawn(process.execPath, [HELPER, '--port', String(port)])
  let printed = ''
  second.stdout.on('data', chunk => (printed += chunk))
  const code = await new Promise(resolve => second.on('exit', resolve))

  assert.equal(code, 2)
  assert.equal(printed.trim(), `busy ${port}`)
})

test('the helper leaves when the process that started it is gone', async () => {
  // A middle process starts the helper and then exits, as a closed session would.
  const middle = spawn(process.execPath, [
    '-e',
    `const { spawn } = require('node:child_process')
     const child = spawn(process.execPath, [${JSON.stringify(HELPER)}, '--port', '0', '--every-ms', '200'], { stdio: 'ignore', detached: true })
     console.log(child.pid)
     child.unref()
     setTimeout(() => process.exit(0), 300)`,
  ])
  let printed = ''
  middle.stdout.on('data', chunk => (printed += chunk))
  await new Promise(resolve => middle.on('exit', resolve))
  const pid = Number(printed.trim())
  const isAlive = () => {
    try {
      process.kill(pid, 0)

      return true
    } catch {
      return false
    }
  }

  const until = Date.now() + 5000
  while (isAlive() && Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.equal(isAlive(), false)
})

test('the newest answers of a log come first, a bad line is skipped, and no more than the limit are kept', () => {
  const text = ['{"id":"d1"}', 'not json', '"a text"', '[1]', 'null', '', '{"id":"d2"}'].join('\r\n')

  assert.deepEqual(newestAnswers(text), [{ id: 'd2' }, { id: 'd1' }])
  assert.deepEqual(newestAnswers(''), [])

  const many = Array.from({ length: 1005 }, (_, index) => JSON.stringify({ id: `d${index}` })).join('\n')
  const kept = newestAnswers(many)
  assert.equal(kept.length, 1000)
  assert.equal(kept[0].id, 'd1004')
  assert.equal(kept.at(-1).id, 'd5')
})

test('the helper serves the answers log to the page: every month file, newest answer first', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dashboard-answers-'))
  await writeFile(join(dir, 'answers-2026-10.jsonl'), '{"id":"d1","answer":"Yes"}\n')
  await writeFile(join(dir, 'answers-2026-11.jsonl'), '{"id":"d2","answer":"No"}\n{"id":"d3","answer":"Later"}\n')
  // Not the log: another file of the folder is never served.
  await writeFile(join(dir, 'plan.json'), '{"id":"secret"}\n')
  await writeFile(join(dir, 'answers-2026-11.jsonl.bak'), '{"id":"old"}\n')
  const helper = start(['--answers', dir])
  const without = start(['--answers', join(dir, 'missing')])
  t.after(async () => {
    helper.child.kill()
    without.child.kill()
    await rm(dir, { recursive: true, force: true })
  })
  const { port } = await ready(helper)

  const got = await ask(port, { path: '/answers' })
  assert.equal(got.status, 200)
  assert.equal(got.headers['cache-control'], 'no-store')
  assert.match(got.headers['content-type'], /^application\/json/)
  assert.deepEqual(JSON.parse(got.text).answers, [
    { id: 'd3', answer: 'Later' },
    { id: 'd2', answer: 'No' },
    { id: 'd1', answer: 'Yes' },
  ])
  // The log is only read, never written through the helper.
  assert.equal((await ask(port, { method: 'POST', path: '/answers', body: '{}' })).status, 405)
  // By this PC's own name only, like the board.
  assert.equal((await ask(port, { path: '/answers', headers: { host: 'evil.example' } })).status, 403)

  // No folder and no file yet is an empty log, not an error.
  const empty = await ask((await ready(without)).port, { path: '/answers' })
  assert.equal(empty.status, 200)
  assert.deepEqual(JSON.parse(empty.text).answers, [])
})

test('a log file that cannot be read is an error, not an empty log', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dashboard-answers-'))
  await writeFile(join(dir, 'answers-2026-10.jsonl'), '{"id":"d1","answer":"Yes"}\n')
  // A folder by a log file's name: reading it fails for another reason than "not there".
  await mkdir(join(dir, 'answers-2026-11.jsonl'))
  const helper = start(['--answers', dir])
  t.after(async () => {
    helper.child.kill()
    await rm(dir, { recursive: true, force: true })
  })

  assert.equal((await ask((await ready(helper)).port, { path: '/answers' })).status, 500)
})
