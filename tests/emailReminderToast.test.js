// Run with: node --test tests/*.test.js
// The project has no DOM test environment, so these tests check the real locale
// files through i18next, and the toast wiring by reading the RSVPModal source.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import i18next from 'i18next'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const locale = (lng) => ({
  translation: JSON.parse(read(`src/i18n/locales/${lng}.json`)),
})

const i18n = i18next.createInstance()
await i18n.init({
  resources: { en: locale('en'), zh: locale('zh') },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
})

const source = read('src/components/RSVPModal.jsx')
const handleSubmit = source.slice(
  source.indexOf('const handleSubmit'),
  source.indexOf('const handleReset'),
)
const SHOW_REMINDER = 'setInfoMessage(t("rsvp.emailReminderToast"))'
const successStart = handleSubmit.indexOf('if (response.ok && body?.status === "Ok") {')
const successEnd = handleSubmit.indexOf('} else {', successStart)
const successBranch = handleSubmit.slice(successStart, successEnd)

test('AC-1: the English reminder has the required wording', () => {
  assert.equal(
    i18n.getFixedT('en')('rsvp.emailReminderToast'),
    'If you do not receive our email within 24 hours, please contact us at jessikheng@gmail.com.',
  )
})

test('AC-1: a successful submit shows the reminder in the info toast', () => {
  assert.ok(successStart >= 0 && successEnd > successStart)
  assert.ok(successBranch.includes(SHOW_REMINDER))
})

test('AC-2: the Chinese reminder has the required wording', () => {
  assert.equal(
    i18n.getFixedT('zh')('rsvp.emailReminderToast'),
    '如果您在24小时内未收到我们的电子邮件，请发邮件至 jessikheng@gmail.com 与我们联系。',
  )
})

test('AC-3: the reminder is only set in the success branch of submit', () => {
  assert.equal(source.split(SHOW_REMINDER).length - 1, 1)
  assert.ok(successBranch.includes(SHOW_REMINDER))
})

test('AC-4: the info toast closes by button or after 6 seconds, leaving the success screen', () => {
  const start = source.indexOf('open={Boolean(infoMessage)}')
  const snackbar = source.slice(start, source.indexOf('</Snackbar>', start))
  assert.ok(start >= 0)
  assert.ok(snackbar.includes('autoHideDuration={6000}'))
  // Both the Snackbar and the Alert close button only clear the message.
  assert.equal(snackbar.split('onClose={() => setInfoMessage("")}').length - 1, 2)
})
