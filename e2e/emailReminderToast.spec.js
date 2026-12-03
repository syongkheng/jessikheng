// Browser tests for JES-1: the 24-hour email reminder toast. The RSVP API is stubbed with page.route().
import { readFileSync } from 'node:fs'
import { expect, test } from './fixtures.js'

const locale = (lng) =>
  JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lng}.json`, import.meta.url), 'utf8')).rsvp
const TEXT = { en: locale('en'), zh: locale('zh') }
const REMINDER = {
  en: 'If you do not receive our email within 24 hours, please contact us at jessikheng@gmail.com.',
  zh: '如果您在24小时内未收到我们的电子邮件，请发邮件至 jessikheng@gmail.com 与我们联系。',
}

const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 390, height: 844 }

const json = (status, body) => ({
  status,
  contentType: 'application/json',
  headers: { 'Access-Control-Allow-Origin': '*' },
  body,
})
const OK = json(200, '{"status":"Ok","data":{"pin":"1234"}}')

const toasts = (page) => page.locator('.MuiSnackbar-root').getByRole('alert')

// `respond` answers the submit request; it gets the Playwright route.
async function stubApi(page, respond) {
  const submissions = []
  await page.route('**/wedding/rsvp/preflight', (route) =>
    route.fulfill(json(200, '{"status":"Ok","data":{"exists":false}}')),
  )
  await page.route('**/wedding/rsvp', async (route) => {
    submissions.push(route.request().postDataJSON())
    await respond(route)
  })
  return submissions
}

// Opens the RSVP modal (q=2) and walks the form to the last step.
async function goToLastStep(page, { language = 'en', attending }) {
  const t = TEXT[language]
  await page.goto('/?q=2')
  const dialog = page.getByRole('dialog')
  if (language === 'zh') await dialog.getByRole('button', { name: '中文' }).click()
  const next = dialog.getByRole('button', { name: t.next, exact: true })
  await dialog.getByLabel(t.emailLabel).fill('guest@example.com')
  await next.click()
  await dialog.getByLabel(t.nameLabel).fill('Test Guest')
  await dialog.getByRole('radio', { name: attending ? t.attendingYes : t.attendingNo }).check()
  await next.click()
  if (attending) await next.click() // event step; declining guests skip it
  const submit = dialog.getByRole('button', { name: t.submit, exact: true })
  await expect(submit).toBeVisible()
  return { t, dialog, submit }
}

async function submitForm(page, options) {
  const form = await goToLastStep(page, options)
  await form.submit.click()
  return form
}

async function expectBottomCentre(page) {
  const toast = toasts(page)
  // Polls until the enter transition has settled.
  await expect(async () => {
    const box = await toast.boundingBox()
    const { width, height } = page.viewportSize()
    expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(2)
    expect(height - (box.y + box.height)).toBeGreaterThanOrEqual(0)
    expect(height - (box.y + box.height)).toBeLessThanOrEqual(40)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    const onTop = await toast.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    })
    expect(onTop, 'toast is covered by something else').toBe(true)
  }).toPass()
}

async function expectReminder(page, { language, dialog, t }) {
  await expect(toasts(page)).toHaveText(REMINDER[language])
  await expect(toasts(page)).toHaveClass(/MuiAlert-(filledInfo|colorInfo)/)
  await expect(dialog.getByText(t.successHeading)).toBeVisible()
  await expectBottomCentre(page)
}

let pageErrors
test.beforeEach(({ page }) => {
  pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
})
test.afterEach(() => expect(pageErrors).toEqual([]))

for (const [language, ac] of [['en', 'AC-1'], ['zh', 'AC-2']]) {
  for (const [attending, label, viewport] of [
    [true, 'attending, desktop', DESKTOP],
    [false, 'declining, phone', PHONE],
  ]) {
    test(`${ac}: ${language} reminder info toast at bottom centre over the success screen (${label})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      let release
      const held = new Promise((resolve) => { release = resolve })
      const submissions = await stubApi(page, async (route) => {
        await held
        await route.fulfill(OK)
      })
      const form = await submitForm(page, { language, attending })
      await expect.poll(() => submissions.length).toBe(1)
      expect(submissions[0].attending).toBe(attending)
      await expect(toasts(page), 'toast must wait for the API reply').toHaveCount(0)
      release()
      await expectReminder(page, { language, ...form })
      await page.screenshot({ path: testInfo.outputPath(`${ac}.png`), animations: 'disabled' })
    })
  }
}

for (const [label, respond] of [
  ['request fails', (route) => route.abort('connectionrefused')],
  ['HTTP 500 with body status Ok', (route) => route.fulfill({ ...OK, status: 500 })],
  ['HTTP 400', (route) => route.fulfill(json(400, '{"status":"Error"}'))],
  ['HTTP 200 with body status Error', (route) => route.fulfill(json(200, '{"status":"Error"}'))],
  ['HTTP 200 with a non-JSON body', (route) => route.fulfill(json(200, 'oops'))],
]) {
  test(`AC-3: only the submit error toast appears when the ${label}`, async ({ page }, testInfo) => {
    const submissions = await stubApi(page, respond)
    const { t, dialog, submit } = await submitForm(page, { attending: true })
    await expect(toasts(page)).toHaveText([t.submitError])
    await expect(toasts(page)).toHaveClass(/MuiAlert-(filledError|colorError)/)
    await expect(submit).toBeEnabled()
    await expect(page.getByText(REMINDER.en)).toHaveCount(0)
    await expect(dialog.getByText(t.successHeading)).toHaveCount(0)
    expect(submissions).toHaveLength(1)
    await page.screenshot({ path: testInfo.outputPath('AC-3.png'), animations: 'disabled' })
  })
}

test('AC-4: the close button dismisses the reminder and the success screen stays open', async ({ page }, testInfo) => {
  await stubApi(page, (route) => route.fulfill(OK))
  const { t, dialog } = await submitForm(page, { attending: true })
  await expect(toasts(page)).toHaveText(REMINDER.en)
  await toasts(page).getByRole('button').click()
  // Well inside the 6 seconds, so it is the button that closed it.
  await expect(toasts(page)).toHaveCount(0, { timeout: 2000 })
  await expect(dialog.getByText(t.successHeading)).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('AC-4-closed.png'), animations: 'disabled' })
})

test('AC-4: the reminder closes by itself after 6 seconds and the success screen stays open', async ({ page }, testInfo) => {
  await page.clock.install()
  await stubApi(page, (route) => route.fulfill(OK))
  const { t, dialog, submit } = await goToLastStep(page, { attending: false })
  // Freeze time so that only runFor() moves the toast's timer.
  await page.clock.pauseAt(Date.now() + 60_000)
  await submit.click()
  // The pointer must not rest where the toast appears: hovering pauses the timer.
  await page.mouse.move(0, 0)
  await expect(toasts(page)).toHaveText(REMINDER.en)
  await page.clock.runFor(5500)
  await expect(toasts(page)).toHaveText(REMINDER.en)
  await page.clock.runFor(1500) // the rest of the 6 seconds and the exit transition
  await expect(toasts(page)).toHaveCount(0)
  await expect(dialog.getByText(t.successHeading)).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('AC-4-timeout.png') })
})
