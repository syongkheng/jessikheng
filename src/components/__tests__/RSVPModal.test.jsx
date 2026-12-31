import { createTheme } from '@mui/material'
import { ThemeProvider } from '@mui/styles'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n/index.js'
import theme from '../../theme.js'
import RSVPModal from '../RSVPModal.jsx'

const REMINDER = {
  en: 'If you do not receive our email within 24 hours, please contact us at jessikheng@gmail.com.',
  zh: '如果您在24小时内未收到我们的电子邮件，请发邮件至 jessikheng@gmail.com 与我们联系。',
}

const reply = (status, body) => async () => new Response(body, { status })
const OK = reply(200, '{"status":"Ok","data":{"pin":"1234"}}')

let root
let container

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})

afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('en')
})

const run = (fn) => act(async () => { await fn() })
const wait = (ms) => run(() => vi.advanceTimersByTimeAsync(ms))
const click = (element) => run(() => element.click())

const button = (name) =>
  [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === name)
const field = (label) =>
  [...document.querySelectorAll('label')].find((l) => l.textContent.replace(/[\s*]+$/, '') === label).control
const toasts = () => [...document.querySelectorAll('.MuiSnackbar-root [role=alert]')]
const toastTexts = () => toasts().map((a) => a.querySelector('.MuiAlert-message').textContent)

// React tracks the input's value, so set it through the native setter.
const type = (input, value) =>
  run(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

// Renders the modal, fills in the form and presses submit on the last step.
async function submitRsvp({ language = 'en', attending = true, submitReply = OK } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url) =>
    String(url).endsWith('/preflight')
      ? new Response('{"status":"Ok","data":{"exists":false}}')
      : submitReply(),
  ))
  await i18n.changeLanguage(language)
  const t = i18n.getFixedT(language)
  await run(() => root.render(
    <ThemeProvider theme={createTheme(theme)}>
      <RSVPModal open onClose={() => {}} onViewStatus={() => {}} />
    </ThemeProvider>,
  ))
  await type(field(t('rsvp.emailLabel')), 'guest@example.com')
  await click(button(t('rsvp.next')))
  await type(field(t('rsvp.nameLabel')), 'Test Guest')
  await click(field(t(attending ? 'rsvp.attendingYes' : 'rsvp.attendingNo')))
  await click(button(t('rsvp.next')))
  if (attending) await click(button(t('rsvp.next'))) // event step; declining guests skip it
  await click(button(t('rsvp.submit')))
  await wait(500)
  return t
}

const successShown = (t) => document.body.textContent.includes(t('rsvp.successHeading'))

describe('RSVPModal 24-hour email reminder toast', () => {
  for (const [language, ac] of [['en', 'AC-1'], ['zh', 'AC-2']]) {
    for (const attending of [true, false]) {
      it(`${ac}: shows the ${language} reminder as an info toast after a successful submit (attending: ${attending})`, async () => {
        const t = await submitRsvp({ language, attending })
        expect(toastTexts()).toEqual([REMINDER[language]])
        expect(toasts()[0].className).toMatch(/MuiAlert-(filledInfo|colorInfo)/)
        expect(document.querySelector('.MuiSnackbar-root').className).toMatch(/anchorOriginBottomCenter/)
        expect(successShown(t)).toBe(true)
      })
    }
  }

  for (const [label, submitReply] of [
    ['request fails', async () => { throw new TypeError('Failed to fetch') }],
    ['HTTP status is 500 with body status Ok', reply(500, '{"status":"Ok"}')],
    ['HTTP status is 400', reply(400, '{"status":"Error"}')],
    ['body status is Error', reply(200, '{"status":"Error"}')],
    ['body is not JSON', reply(200, 'oops')],
  ]) {
    it(`AC-3: shows only the submit error toast when the ${label}`, async () => {
      const t = await submitRsvp({ submitReply })
      expect(toastTexts()).toEqual([t('rsvp.submitError')])
      expect(document.body.textContent).not.toContain(REMINDER.en)
      expect(successShown(t)).toBe(false)
    })
  }

  for (const [language, line] of [['en', 'Reference: req_0a1b2c3d4e5f'], ['zh', '参考编号：req_0a1b2c3d4e5f']]) {
    it(`shows the server's reference with a 5xx (${language}), until the toast is closed`, async () => {
      const t = await submitRsvp({
        language,
        submitReply: async () =>
          new Response('{}', { status: 500, headers: { 'X-Request-Id': 'req_0a1b2c3d4e5f' } }),
      })
      expect(toastTexts()).toEqual([`${t('rsvp.submitError')}${line}`])
      await wait(10_000)
      await click(document.body) // a tap outside
      await wait(1000)
      expect(toasts()).toHaveLength(1)
      await click(toasts()[0].querySelector('button'))
      await wait(1000)
      expect(toasts()).toEqual([])
    })
  }

  it('still closes a toast without a reference on a tap outside', async () => {
    await submitRsvp({ submitReply: reply(400, '{}') })
    await click(document.body)
    await wait(1000)
    expect(toasts()).toEqual([])
  })

  it('shows no reference for a 4xx', async () => {
    const t = await submitRsvp({
      submitReply: async () =>
        new Response('{}', { status: 400, headers: { 'X-Request-Id': 'req_0a1b2c3d4e5f' } }),
    })
    expect(toastTexts()).toEqual([t('rsvp.submitError')])
  })

  it('AC-4: closes the reminder with its close button and keeps the success screen', async () => {
    const t = await submitRsvp()
    await click(toasts()[0].querySelector('button'))
    await wait(1000) // exit transition, well inside the 6 seconds
    expect(toasts()).toEqual([])
    expect(successShown(t)).toBe(true)
  })

  it('AC-4: closes the reminder by itself after 6 seconds and keeps the success screen', async () => {
    const t = await submitRsvp() // 500 ms of the 6 seconds have passed
    await wait(5000)
    expect(toastTexts()).toEqual([REMINDER.en])
    await wait(600) // past 6 seconds: the timer fires
    await wait(1000) // exit transition
    expect(toasts()).toEqual([])
    expect(successShown(t)).toBe(true)
  })
})
