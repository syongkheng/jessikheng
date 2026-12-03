// End-to-end tests for JES-1. Run with: node --test e2e/*.test.js
//
// The project has no browser test dependency, so this drives a headless Chrome
// over the DevTools protocol using only Node (>= 22) built-ins. It starts the
// Vite dev server itself (E2E_PORT, default 5227) and stops it afterwards.
// Every call to the RSVP API (localhost:3000 in dev) is intercepted and mocked,
// and external hosts are unresolvable, so no real backend is ever reached.
// Set CHROME_PATH to choose the browser.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PORT = Number(process.env.E2E_PORT || 5227)
const APP_URL = `http://localhost:${PORT}/?q=2` // q=2 opens the RSVP modal
const SHOTS = join(ROOT, 'test-results')

const TEXT = {
  en: {
    reminder:
      'If you do not receive our email within 24 hours, please contact us at jessikheng@gmail.com.',
    email: 'Email', name: 'Full Name', next: 'Next', yes: 'Joyfully accept',
    no: 'Regretfully decline', submit: 'Send RSVP', success: 'Thank You!',
    error: 'Something went wrong sending your RSVP. Please try again.',
  },
  zh: {
    reminder: '如果您在24小时内未收到我们的电子邮件，请发邮件至 jessikheng@gmail.com 与我们联系。',
    success: '谢谢您！',
  },
}

const OK = { code: 200, body: JSON.stringify({ status: 'Ok', data: { pin: '1234' } }) }
const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 390, height: 844 }

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  const shells = existsSync(cache)
    ? readdirSync(cache)
        .filter((d) => d.startsWith('chromium_headless_shell-'))
        .sort()
        .reverse()
        .map((d) => join(cache, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell'))
    : []
  const found = [
    ...shells,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find((path) => existsSync(path))
  if (!found) throw new Error('No Chrome found; set CHROME_PATH')
  return found
}

let server
let chrome
let socket
let profile
let nextId = 0
const pending = new Map()
const listeners = new Map() // sessionId -> event handler

function send(method, params = {}, sessionId) {
  const id = ++nextId
  socket.send(JSON.stringify({ id, method, params, sessionId }))
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }))
}

async function waitFor(check, label, timeout = 10000) {
  const end = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`)
    await sleep(50)
  }
}

async function openPage(viewport, rsvpReply) {
  const { browserContextId } = await send('Target.createBrowserContext')
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const cdp = (method, params) => send(method, params, sessionId)
  const submissions = []
  const exceptions = []

  listeners.set(sessionId, async ({ method, params }) => {
    if (method === 'Runtime.exceptionThrown') exceptions.push(params.exceptionDetails.text)
    if (method !== 'Fetch.requestPaused') return
    const { requestId, request } = params
    const headers = [
      { name: 'Access-Control-Allow-Origin', value: '*' },
      { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
      { name: 'Access-Control-Allow-Methods', value: 'POST, GET, OPTIONS' },
      { name: 'Content-Type', value: 'application/json' },
    ]
    const fulfill = (code, body) =>
      cdp('Fetch.fulfillRequest', {
        requestId,
        responseCode: code,
        responseHeaders: headers,
        body: Buffer.from(body).toString('base64'),
      })
    const path = new URL(request.url).pathname
    if (request.method === 'OPTIONS') return fulfill(204, '')
    if (path === '/wedding/rsvp/preflight') {
      return fulfill(200, JSON.stringify({ status: 'Ok', data: { exists: false } }))
    }
    if (path === '/wedding/rsvp') {
      submissions.push(JSON.parse(request.postData))
      const reply = await rsvpReply
      if (reply.networkError) {
        return cdp('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' })
      }
      return fulfill(reply.code, reply.body)
    }
    return fulfill(200, '{"status":"Ok"}')
  })

  await cdp('Page.enable')
  await cdp('Runtime.enable')
  await cdp('Fetch.enable', { patterns: [{ urlPattern: 'http://localhost:3000/*' }] })
  await cdp('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false })
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true })
  await cdp('Page.navigate', { url: APP_URL })

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await cdp('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description)
    return result.value
  }

  const find = {
    button: (text) =>
      `[...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`,
    input: (label) =>
      `[...document.querySelectorAll('[role=dialog] label')].find((l) => l.textContent.replace(/[\\s*\\u2009]+$/, '') === ${JSON.stringify(label)})?.control`,
    radio: (label) =>
      `[...document.querySelectorAll('[role=dialog] label')].find((l) => l.textContent.trim() === ${JSON.stringify(label)})`,
  }

  const act = async (element, action, label) => {
    await waitFor(() => evaluate(`Boolean(${element}) && !(${element}).disabled`), label, 30000)
    await evaluate(`(${element}).${action}()`)
  }

  const page = {
    cdp,
    evaluate,
    submissions,
    exceptions,
    click: (text) => act(find.button(text), 'click', `button ${text}`),
    choose: (label) => act(find.radio(label), 'click', `radio ${label}`),
    async fill(label, value) {
      await act(find.input(label), 'focus', `field ${label}`)
      await cdp('Input.insertText', { text: value })
    },
    toasts: () =>
      evaluate(`[...document.querySelectorAll('.MuiSnackbar-root [role=alert]')].map((a) => ({
        text: a.querySelector('.MuiAlert-message').textContent,
        classes: a.className,
      }))`),
    dialogText: () => evaluate(`document.querySelector('[role=dialog]')?.innerText ?? ''`),
    // Box of the first toast once its enter transition has settled.
    async toastBox() {
      await sleep(600)
      return evaluate(`(() => {
        const a = document.querySelector('.MuiSnackbar-root [role=alert]')
        const r = a.getBoundingClientRect()
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          onTop: a.contains(top), width: innerWidth, height: innerHeight }
      })()`)
    },
    async screenshot(name) {
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(SHOTS, name), Buffer.from(data, 'base64'))
    },
    async close() {
      listeners.delete(sessionId)
      await send('Target.disposeBrowserContext', { browserContextId })
    },
  }
  return page
}

// Walks the form to the last step. `t` holds the labels of the chosen language.
async function goToLastStep(page, { language = 'en', attending }) {
  let t = TEXT.en
  if (language === 'zh') {
    const { default: zh } = await import('../src/i18n/locales/zh.json', { with: { type: 'json' } })
    const r = zh.rsvp
    t = {
      ...TEXT.zh,
      email: r.emailLabel, name: r.nameLabel, next: r.next, yes: r.attendingYes,
      no: r.attendingNo, submit: r.submit,
    }
    await page.click('中文')
  }
  await page.fill(t.email, 'guest@example.com')
  await page.click(t.next)
  await page.fill(t.name, 'Test Guest')
  await page.choose(attending ? t.yes : t.no)
  await page.click(t.next)
  if (attending) await page.click(t.next) // event step; declining guests skip it
  await waitFor(() => page.evaluate(
    `[...document.querySelectorAll('[role=dialog] button[type=submit]')].some((b) => b.textContent.trim() === ${JSON.stringify(t.submit)})`,
  ), 'last step')
  return t
}

async function withPage(viewport, reply, run) {
  const page = await openPage(viewport, reply)
  try {
    await run(page)
    assert.deepEqual(page.exceptions, [])
  } finally {
    await page.close()
  }
}

async function submitSuccessfully(page, options) {
  const t = await goToLastStep(page, options)
  await page.click(t.submit)
  await waitFor(async () => (await page.toasts()).length > 0, 'toast')
  return t
}

function assertBottomCentre(box) {
  const centre = (box.left + box.right) / 2
  assert.ok(Math.abs(centre - box.width / 2) <= 2, `not centred: ${JSON.stringify(box)}`)
  assert.ok(box.bottom <= box.height && box.height - box.bottom <= 40, `not at bottom: ${JSON.stringify(box)}`)
  assert.ok(box.left >= 0 && box.right <= box.width, `overflows: ${JSON.stringify(box)}`)
  assert.ok(box.onTop, 'toast is covered by something else')
}

describe('JES-1: 24-hour email reminder toast (browser)', { timeout: 180000 }, () => {
  before(async () => {
    mkdirSync(SHOTS, { recursive: true })
    const taken = await fetch(`http://localhost:${PORT}/`).then(() => true, () => false)
    assert.equal(taken, false, `port ${PORT} is already in use`)
    server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort'], {
      cwd: ROOT,
      stdio: 'ignore',
    })
    await waitFor(() => fetch(`http://localhost:${PORT}/`).then((r) => r.ok, () => false), 'dev server', 30000)

    profile = mkdtempSync(join(tmpdir(), 'jes1-chrome-'))
    chrome = spawn(findChrome(), [
      '--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    let log = ''
    chrome.stderr.on('data', (chunk) => { log += chunk })
    const url = await waitFor(() => log.match(/DevTools listening on (ws:\S+)/)?.[1], 'Chrome', 30000)
    await sleep(1000) // a browser that cannot run here dies right after listening
    const died = () => new Error(`Chrome exited (${chrome.exitCode ?? chrome.signalCode}):\n${log.slice(-1500)}`)
    if (chrome.exitCode !== null || chrome.signalCode !== null) throw died()

    socket = new WebSocket(url)
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(died()) })
    chrome.once('exit', () => {
      for (const call of pending.values()) call.reject(died())
      pending.clear()
    })
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      if (message.id) {
        const call = pending.get(message.id)
        pending.delete(message.id)
        if (message.error) call?.reject(new Error(`${call.method}: ${message.error.message}`))
        else call?.resolve(message.result)
      } else {
        listeners.get(message.sessionId)?.(message)?.catch?.(() => {})
      }
    }
  })

  after(async () => {
    socket?.close()
    for (const child of [chrome, server]) {
      if (child && child.exitCode === null && child.signalCode === null) {
        const gone = new Promise((resolve) => child.once('exit', resolve))
        child.kill()
        await gone
      }
    }
    if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
  })

  for (const [attending, label, viewport, shot] of [
    [true, 'attending, desktop', DESKTOP, 'JES-1-AC-1-en-attending-desktop.png'],
    [false, 'declining, phone', PHONE, 'JES-1-AC-1-en-declining-phone.png'],
  ]) {
    test(`AC-1: English reminder info toast at bottom centre over the success screen (${label})`, async () => {
      let reply
      await withPage(viewport, new Promise((resolve) => { reply = resolve }), async (page) => {
        const t = await goToLastStep(page, { attending })
        assert.deepEqual(await page.toasts(), [])
        await page.click(t.submit)
        await waitFor(() => page.submissions.length === 1, 'submission')
        await sleep(500)
        assert.deepEqual(await page.toasts(), [], 'toast must wait for the API reply')
        assert.equal(page.submissions[0].attending, attending)
        reply(OK)
        await waitFor(async () => (await page.toasts()).length > 0, 'toast')
        const toasts = await page.toasts()
        assert.equal(toasts.length, 1)
        assert.equal(toasts[0].text, TEXT.en.reminder)
        assert.match(toasts[0].classes, /MuiAlert-(filledInfo|colorInfo)/)
        assert.ok((await page.dialogText()).includes(TEXT.en.success))
        const box = await page.toastBox()
        await page.screenshot(shot)
        assertBottomCentre(box)
      })
    })
  }

  for (const [attending, label, viewport, shot] of [
    [true, 'attending, desktop', DESKTOP, 'JES-1-AC-2-zh-attending-desktop.png'],
    [false, 'declining, phone', PHONE, 'JES-1-AC-2-zh-declining-phone.png'],
  ]) {
    test(`AC-2: Chinese reminder info toast after a successful submit (${label})`, async () => {
      await withPage(viewport, OK, async (page) => {
        await submitSuccessfully(page, { language: 'zh', attending })
        const toasts = await page.toasts()
        assert.equal(toasts.length, 1)
        assert.equal(toasts[0].text, TEXT.zh.reminder)
        assert.match(toasts[0].classes, /MuiAlert-(filledInfo|colorInfo)/)
        assert.ok((await page.dialogText()).includes(TEXT.zh.success))
        const box = await page.toastBox()
        await page.screenshot(shot)
        assertBottomCentre(box)
      })
    })
  }

  for (const [label, reply, shot] of [
    ['request fails', { networkError: true }, 'JES-1-AC-3-network-error.png'],
    ['HTTP 500 with body status Ok', { ...OK, code: 500 }],
    ['HTTP 400', { code: 400, body: '{"status":"Error"}' }],
    ['HTTP 200 with body status Error', { code: 200, body: '{"status":"Error"}' }],
    ['HTTP 200 with a non-JSON body', { code: 200, body: 'oops' }],
  ]) {
    test(`AC-3: only the submit error toast appears when the ${label}`, async () => {
      await withPage(DESKTOP, reply, async (page) => {
        const t = await submitSuccessfully(page, { attending: true })
        await sleep(1000)
        const toasts = await page.toasts()
        if (shot) await page.screenshot(shot)
        assert.deepEqual(toasts.map((toast) => toast.text), [t.error])
        assert.match(toasts[0].classes, /MuiAlert-(filledError|colorError)/)
        const text = await page.evaluate('document.body.innerText')
        assert.ok(!text.includes(TEXT.en.reminder))
        assert.ok(!(await page.dialogText()).includes(t.success))
        assert.equal(page.submissions.length, 1)
      })
    })
  }

  test('AC-4: the close button dismisses the reminder and the success screen stays open', async () => {
    await withPage(DESKTOP, OK, async (page) => {
      await submitSuccessfully(page, { attending: true })
      await page.toastBox()
      const point = await page.evaluate(`(() => {
        const r = document.querySelector('.MuiSnackbar-root [role=alert] button').getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      })()`)
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await page.cdp('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
      }
      await waitFor(async () => (await page.toasts()).length === 0, 'toast to close', 2000)
      await sleep(500)
      assert.ok((await page.dialogText()).includes(TEXT.en.success))
      await page.screenshot('JES-1-AC-4-after-close.png')
    })
  })

  test('AC-4: the reminder closes by itself after 6 seconds and the success screen stays open', async () => {
    await withPage(DESKTOP, OK, async (page) => {
      await submitSuccessfully(page, { attending: false })
      const shown = Date.now()
      await sleep(5000)
      assert.equal((await page.toasts())[0]?.text, TEXT.en.reminder, 'closed before 6 seconds')
      await waitFor(async () => (await page.toasts()).length === 0, 'auto-hide', 3000)
      const elapsed = Date.now() - shown
      console.log(`# reminder disappeared ${elapsed} ms after it appeared`)
      assert.ok(elapsed >= 5500 && elapsed <= 7500, `gone after ${elapsed} ms`)
      assert.ok((await page.dialogText()).includes(TEXT.en.success))
      await page.screenshot('JES-1-AC-4-after-timeout.png')
    })
  })
})
