import { createTheme } from '@mui/material'
import { ThemeProvider } from '@mui/styles'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n/index.js'
import theme from '../../theme.js'
import RsvpStatusPage from '../RsvpStatusPage.jsx'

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
})

const run = (fn) => act(async () => { await fn() })
const wait = (ms) => run(() => vi.advanceTimersByTimeAsync(ms))
const click = (element) => run(() => element.click())
const toasts = () => [...document.querySelectorAll('.MuiSnackbar-root [role=alert]')]
const field = (label) =>
  [...document.querySelectorAll('label')].find((l) => l.textContent.replace(/[\s*]+$/, '') === label).control
const type = (input, value) =>
  run(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

describe('RsvpStatusPage error toast', () => {
  it('keeps a 5xx reference through a tap outside and the timer, until closed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response('{}', { status: 500, headers: { 'X-Request-Id': 'req_0a1b2c3d4e5f' } }),
    ))
    const t = i18n.getFixedT('en')
    await run(() => root.render(
      <ThemeProvider theme={createTheme(theme)}>
        <RsvpStatusPage onBack={() => {}} />
      </ThemeProvider>,
    ))
    await type(field(t('rsvp.statusNameLabel')), 'Test Guest')
    await type(field(t('rsvp.statusPinLabel')), '1234')
    await click(document.querySelector('button[type=submit]'))
    await wait(500)
    expect(toasts()[0].textContent).toContain('req_0a1b2c3d4e5f')

    await click(document.body)
    await wait(10_000)
    expect(toasts()).toHaveLength(1)
    await click(toasts()[0].querySelector('button'))
    await wait(1000)
    expect(toasts()).toEqual([])
  })
})
