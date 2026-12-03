// Run with: node --test tests/*.test.js
// The project has no DOM test environment, so these tests check the real locale
// files through i18next, run handleSubmit (taken from the RSVPModal source) with
// a mocked fetch, and check the toast markup by reading the source.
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
const snackbarStart = source.indexOf('open={Boolean(infoMessage)}')
const snackbar = source.slice(snackbarStart, source.indexOf('</Snackbar>', snackbarStart))

// handleSubmit is plain JavaScript, so it can run outside React when everything
// it reads from the component is passed in. Returns the last value of each toast.
async function submit({ lng = 'en', attending = 'yes', fetch }) {
  const toasts = { info: '', error: '', submitted: false }
  const scope = {
    stepName: 'message',
    form: {
      name: 'Test Guest', email: 'guest@example.com', contactNumber: '', attending,
      dietaryRestrictions: '', meal: '', message: '', additionalGuestCount: 0,
      guestNames: [], guestEmails: [], guestMeals: [],
    },
    t: i18n.getFixedT(lng),
    fetch,
    RSVP_ENDPOINT: '/wedding/rsvp',
    setSubmitting: () => {},
    setSubmittedPin: () => {},
    setSubmitted: (value) => { toasts.submitted = value },
    setSubmitError: (value) => { toasts.error = value },
    setInfoMessage: (value) => { toasts.info = value },
  }
  const run = new Function(...Object.keys(scope), `${handleSubmit}; return handleSubmit`)(
    ...Object.values(scope),
  )
  await run({ preventDefault: () => {} })
  return toasts
}

const reply = (status, body) => async () => new Response(body, { status })
const OK = reply(200, '{"status":"Ok","data":{"pin":"1234"}}')

for (const lng of ['en', 'zh']) {
  const ac = lng === 'en' ? 'AC-1' : 'AC-2'
  for (const attending of ['yes', 'no']) {
    test(`${ac}: a successful submit (${lng}, attending ${attending}) sets the reminder`, async () => {
      assert.deepEqual(await submit({ lng, attending, fetch: OK }), {
        info: i18n.getFixedT(lng)('rsvp.emailReminderToast'),
        error: '',
        submitted: true,
      })
    })
  }
}

for (const [label, fetch] of [
  ['request fails', async () => { throw new TypeError('Failed to fetch') }],
  ['HTTP 500 with body status Ok', reply(500, '{"status":"Ok"}')],
  ['HTTP 400', reply(400, '{"status":"Error"}')],
  ['HTTP 200 with body status Error', reply(200, '{"status":"Error"}')],
  ['HTTP 200 with a non-JSON body', reply(200, 'oops')],
]) {
  test(`AC-3: only the submit error is set when the ${label}`, async () => {
    assert.deepEqual(await submit({ fetch }), {
      info: '',
      error: i18n.getFixedT('en')('rsvp.submitError'),
      submitted: false,
    })
  })
}

test('AC-1: the English reminder has the required wording', () => {
  assert.equal(
    i18n.getFixedT('en')('rsvp.emailReminderToast'),
    'If you do not receive our email within 24 hours, please contact us at jessikheng@gmail.com.',
  )
})

test('AC-1: the info toast is an info alert at the bottom centre', () => {
  assert.ok(snackbarStart >= 0)
  assert.ok(snackbar.includes('anchorOrigin={{ vertical: "bottom", horizontal: "center" }}'))
  assert.ok(snackbar.includes('severity="info"'))
  assert.ok(snackbar.includes('{infoMessage}'))
})

test('AC-2: the Chinese reminder has the required wording', () => {
  assert.equal(
    i18n.getFixedT('zh')('rsvp.emailReminderToast'),
    '如果您在24小时内未收到我们的电子邮件，请发邮件至 jessikheng@gmail.com 与我们联系。',
  )
})

test('AC-3: submit is the only place that sets the reminder', () => {
  assert.equal(source.split('rsvp.emailReminderToast').length - 1, 1)
  assert.ok(handleSubmit.includes('rsvp.emailReminderToast'))
})

test('AC-4: the info toast closes by button or after 6 seconds, leaving the success screen', () => {
  assert.ok(snackbarStart >= 0)
  assert.ok(snackbar.includes('autoHideDuration={6000}'))
  // Both the Snackbar and the Alert close button only clear the message.
  assert.equal(snackbar.split('onClose={() => setInfoMessage("")}').length - 1, 2)
})
