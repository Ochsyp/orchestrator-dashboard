// The dashboard's one background process. It serves the dashboard page to
// this PC only, keeps the latest board the mod hands it, and prints the PC's
// memory and CPU load every 15 seconds for the mod to read.
//
// It talks to the mod through its standard output, one line each:
//   ready <port> <token>   the page is being served; the token allows posting a board
//   busy <port>            another program, such as a second helper, has the port; this one leaves
//   pc <free KB>|<total KB>|<cpu percent>
//   action <json>          a click on the page (an answer, a merge, a publish, ...), for the mod to check and act on

import { spawn } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const DEFAULT_PORT = 47821
const DEFAULT_EVERY_MS = 15_000
const MAX_BODY_BYTES = 1_000_000
// A click carries at most 4,100 characters of text: a step's answer or a typed
// request of 4,000, or a new project's name of 100 and text of 4,000
// (hooks/actions.ts). In JSON one character takes at most six bytes (an escape
// such as \u001b), so 24,600, plus room for the rest.
const MAX_ACTION_BYTES = 32_000
// How many of the user's answers the page gets to search.
const ANSWERS_SHOWN = 1000
// The page this helper serves. Only the tests name another one, with `--page`.
const pagePath = () => {
  const at = process.argv.indexOf('--page')

  return at === -1 ? fileURLToPath(new URL('./page.html', import.meta.url)) : String(process.argv[at + 1])
}
const PAGE_UNREADABLE = 'The dashboard page could not be read. Reload in a moment.'
// The page may only run its own inline code and talk back to this helper, and
// no other website may show it in a frame, where a click could be stolen.
const PAGE_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// Share of time the processors were busy between two samples, 0 to 100.
export const cpuPercent = (before, after) => {
  let idle = 0
  let total = 0
  after.forEach((now, index) => {
    const was = before[index]
    if (!was) return
    idle += now.idle - was.idle
    total += now.total - was.total
  })

  return total <= 0 ? 0 : Math.round(100 * (1 - idle / total))
}

const sampleCpu = () =>
  os.cpus().map(({ times }) => ({
    idle: times.idle,
    total: times.user + times.nice + times.sys + times.idle + times.irq,
  }))

const option = (name, fallback) => {
  const at = process.argv.indexOf(name)

  return at === -1 ? fallback : Number(process.argv[at + 1])
}

// The folder with the log of the user's answers, which the mod writes one
// line per answer into one file per month (hooks/answers.ts, answersName).
// It is the orchestrator's folder; only the tests name another one, with
// `--answers` on the command line.
const answersDir = () => {
  const at = process.argv.indexOf('--answers')

  return at === -1 ? join(os.homedir(), '.claude', 'orchestrator') : String(process.argv[at + 1])
}
const ANSWERS_FILE = /^answers-\d{4}-\d{2}\.jsonl$/

// The newest answers of the log, newest first: the month files from the
// newest back until enough are read. No folder or no file yet is an empty
// log. A file that is there and cannot be read throws, so the page can say
// that the log could not be loaded instead of showing a part as the whole.
const readAnswers = async (dir, max = ANSWERS_SHOWN) => {
  let names
  try {
    names = (await readdir(dir)).filter(name => ANSWERS_FILE.test(name)).sort().reverse()
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const answers = []
  for (const name of names) {
    if (answers.length >= max) break
    answers.push(...newestAnswers(await readFile(join(dir, name), 'utf8'), max - answers.length))
  }

  return answers
}

// What the page gets of the log: its newest lines, newest first. A line
// that is no JSON object (cut off, or edited by hand) is skipped.
export const newestAnswers = (fileText, max = ANSWERS_SHOWN) =>
  fileText
    .split(/\r?\n/)
    .flatMap(raw => {
      try {
        const value = JSON.parse(raw)

        return typeof value === 'object' && value !== null && !Array.isArray(value) ? [value] : []
      } catch {
        return []
      }
    })
    .slice(-max)
    .reverse()

// A command is one line of plain characters; nothing else is ever copied.
const COPY_TEXT = /^[\x20-\x7E]{1,2000}$/

// A clip program that has not ended after this long is ended, so a Copy
// click always gets its answer and the page can try another way.
const COPY_LIMIT_MS = 3000

// The program that puts what it reads on this PC's clipboard: Windows' own
// clip.exe, by its full path, so nothing else on the PATH can stand in for
// it. Only the tests name another one, with `--clip` on the command line;
// the environment cannot.
const clipArgv = () => {
  const at = process.argv.indexOf('--clip')
  if (at !== -1) {
    try {
      const given = JSON.parse(process.argv[at + 1] ?? 'null')
      if (Array.isArray(given) && given.length > 0 && given.every(one => typeof one === 'string')) {
        return given
      }
    } catch {
      // Not a list: nothing is copied.
    }

    return null
  }
  if (process.platform !== 'win32') return null

  return [`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\clip.exe`]
}

// Puts `text` on the clipboard, for a browser that lets a page copy
// nothing. The text is handed to the program's input, never to a shell, and
// without a line break, so pasting it runs nothing by itself.
const toClipboard = text =>
  new Promise(resolve => {
    const argv = clipArgv()
    if (argv === null) return resolve(false)

    let child
    try {
      child = spawn(argv[0], argv.slice(1), { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    } catch {
      return resolve(false)
    }
    const limit = setTimeout(() => {
      child.kill()
      resolve(false)
    }, COPY_LIMIT_MS)
    const end = isCopied => {
      clearTimeout(limit)
      resolve(isCopied)
    }
    child.on('error', () => end(false))
    child.on('close', code => end(code === 0))
    child.stdin.on('error', () => {})
    child.stdin.end(text)
  })

const send = (response, status, headers = {}, body = '') => {
  response.writeHead(status, { 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', ...headers })
  response.end(body)
}

// A token header matches only the very token, compared in constant time.
const isToken = (given, token) => {
  if (typeof given !== 'string') return false
  const a = Buffer.from(given)
  const b = Buffer.from(token)

  return a.length === b.length && timingSafeEqual(a, b)
}

const readBody = (request, maxBytes) =>
  new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    request.on('data', chunk => {
      size += chunk.length
      if (size > maxBytes) {
        // Refused, but the rest is still read and dropped, so the sender
        // gets its "400" instead of a broken connection.
        reject(new Error('too large'))
        chunks.length = 0

        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })

const main = () => {
  const wantedPort = option('--port', DEFAULT_PORT)
  const everyMs = option('--every-ms', DEFAULT_EVERY_MS)
  const page = pagePath()
  // Two secrets, made new on every start. The mod gets `token` on the ready
  // line and needs it to post a board. The page gets `actionToken` with the
  // board and needs it to post a click. Another website cannot read the
  // board, so it cannot learn the action token and cannot click for the user.
  const token = randomBytes(16).toString('hex')
  const actionToken = randomBytes(16).toString('hex')
  const parent = process.ppid
  let board = { view: null, sentAt: null }
  let hosts = []

  const say = line => process.stdout.write(`${line}\n`)
  // Nobody is reading any more: the session that started this is gone.
  process.stdout.on('error', () => process.exit(0))

  const handle = async (request, response) => {
    // Only this PC, by its own name: a web page elsewhere must not be able
    // to reach the dashboard through a made-up host name.
    if (!hosts.includes(request.headers.host)) return send(response, 403)

    const path = (request.url ?? '/').split('?')[0]
    if (path === '/') {
      if (request.method !== 'GET') return send(response, 405)

      let html
      try {
        html = await readFile(page)
      } catch {
        // Missing or locked: the browser shows a plain sentence instead of
        // its own blank error, and the helper goes on.
        return send(
          response,
          500,
          { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
          PAGE_UNREADABLE,
        )
      }

      return send(
        response,
        200,
        {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': PAGE_POLICY,
        },
        html,
      )
    }
    if (path === '/action') {
      if (request.method !== 'POST') return send(response, 405)
      if (!isToken(request.headers['x-dashboard-action'], actionToken)) return send(response, 403)

      try {
        // Written out again as one line, whatever line breaks the page sent.
        say(`action ${JSON.stringify(JSON.parse(await readBody(request, MAX_ACTION_BYTES)))}`)
      } catch {
        return send(response, 400)
      }

      return send(response, 204)
    }
    if (path === '/copy') {
      // The Copy button of a step. Like a click, it needs the token only the
      // page has, so no other website can write to the clipboard through here.
      if (request.method !== 'POST') return send(response, 405)
      if (!isToken(request.headers['x-dashboard-action'], actionToken)) return send(response, 403)

      let text
      try {
        text = JSON.parse(await readBody(request, MAX_ACTION_BYTES)).text
      } catch {
        return send(response, 400)
      }
      if (typeof text !== 'string' || !COPY_TEXT.test(text)) return send(response, 400)

      return send(response, (await toClipboard(text)) ? 204 : 500)
    }
    if (path === '/answers') {
      // Read for the page's "Your answers" view, each time it opens. No log
      // yet is an empty list, not an error.
      if (request.method !== 'GET') return send(response, 405)

      let answers
      try {
        answers = await readAnswers(answersDir())
      } catch {
        return send(response, 500)
      }

      return send(
        response,
        200,
        { 'content-type': 'application/json', 'cache-control': 'no-store' },
        JSON.stringify({ answers }),
      )
    }
    if (path !== '/board') return send(response, 404)

    if (request.method === 'GET') {
      return send(
        response,
        200,
        { 'content-type': 'application/json', 'cache-control': 'no-store' },
        JSON.stringify({ ...board, actionToken, now: Date.now() }),
      )
    }
    if (request.method !== 'POST') return send(response, 405)
    if (!isToken(request.headers['x-dashboard-token'], token)) return send(response, 403)

    try {
      board = { view: JSON.parse(await readBody(request, MAX_BODY_BYTES)), sentAt: Date.now() }
    } catch {
      return send(response, 400)
    }

    return send(response, 204)
  }

  // A request that fails inside gets a 500; the helper itself goes on.
  const server = http.createServer(async (request, response) => {
    try {
      await handle(request, response)
    } catch {
      if (!response.headersSent) send(response, 500)
      else response.destroy()
    }
  })

  server.on('error', error => {
    if (error.code !== 'EADDRINUSE') throw error
    say(`busy ${wantedPort}`)
    process.exit(2)
  })

  server.listen(wantedPort, '127.0.0.1', () => {
    const { port } = server.address()
    hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
    say(`ready ${port} ${token}`)

    let last = sampleCpu()
    const report = () => {
      // Leave when the session that started this helper is gone, so a closed
      // or crashed session never leaves a helper running.
      try {
        process.kill(parent, 0)
      } catch {
        process.exit(0)
      }
      const now = sampleCpu()
      say(
        `pc ${Math.round(os.freemem() / 1024)}|${Math.round(os.totalmem() / 1024)}|${cpuPercent(last, now)}`,
      )
      last = now
    }
    // A first reading after a second, so the page is not empty for 15 seconds.
    setTimeout(report, Math.min(1000, everyMs))
    setInterval(report, everyMs)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
