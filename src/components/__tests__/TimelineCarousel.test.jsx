import { createTheme } from '@mui/material'
import { ThemeProvider } from '@mui/styles'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { timelineMoments } from '../../data/timelineMoments.js'
import i18n from '../../i18n'
import theme from '../../theme.js'
import TimelineCarousel from '../TimelineCarousel.jsx'

const YEARS = timelineMoments.map((moment) => String(moment.year))
const FIRST = YEARS[0]
const SECOND = YEARS[1]
const LAST = YEARS.at(-1)

let root
let container
let setIntersecting
let scrollTo
let scrollIntoView
let tabHidden

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  tabHidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => tabHidden)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) {
      setIntersecting = (isIntersecting) => run(() => callback([{ isIntersecting }]))
    }
    observe() {}
    disconnect() {}
  })
  // jsdom has no scrolling, so neither method exists to spy on.
  scrollTo = Element.prototype.scrollTo = vi.fn()
  scrollIntoView = Element.prototype.scrollIntoView = vi.fn()
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})

afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  delete Element.prototype.scrollTo
  delete Element.prototype.scrollIntoView
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await i18n.changeLanguage('en')
})

const run = (fn) => act(async () => { await fn() })
const wait = (ms) => run(() => vi.advanceTimersByTimeAsync(ms))
const click = (element) => run(() => element.click())

// Renders the carousel, on screen unless told otherwise.
async function renderCarousel({ reducedMotion = false, onScreen = true, language = 'en' } = {}) {
  vi.stubGlobal('matchMedia', (query) => ({
    matches: reducedMotion && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }))
  await i18n.changeLanguage(language)
  await run(() => root.render(
    <ThemeProvider theme={createTheme(theme)}>
      <TimelineCarousel />
    </ThemeProvider>,
  ))
  if (onScreen) await setIntersecting(true)
  return i18n.getFixedT(language)
}

const byLabel = (key) => container.querySelector(`button[aria-label="${i18n.t(key)}"]`)
const tapPrevious = () => click(byLabel('gallery.previousPhotoLabel'))
const tapNext = () => click(byLabel('gallery.nextPhotoLabel'))
const yearButtons = () => [...container.querySelectorAll('button[aria-current]')]
const yearButton = (year) => yearButtons().find((b) => b.textContent === year)
const activeYear = () => yearButtons().find((b) => b.getAttribute('aria-current') === 'true').textContent
const exposedPhotos = () =>
  [...container.querySelectorAll('[aria-hidden="false"] img')].map((img) => img.getAttribute('src'))
const exposedCaptions = () =>
  [...container.querySelectorAll('p[aria-hidden="false"]')].map((p) => p.textContent)

// `touches` lists the fingers still down; `changedTouches` the one that moved.
const touch = (element, type, clientX) =>
  run(() => {
    const event = new Event(type, { bubbles: true })
    const fingers = [{ clientX }]
    Object.defineProperty(event, 'touches', { value: type === 'touchstart' ? fingers : [] })
    Object.defineProperty(event, 'changedTouches', { value: fingers })
    element.dispatchEvent(event)
  })
// Starts on a tap zone, as a real swipe across the photo would.
async function swipe(fromX, toX) {
  const zone = byLabel('gallery.nextPhotoLabel')
  await touch(zone, 'touchstart', fromX)
  await touch(zone, 'touchend', toX)
}

const setTabHidden = (hidden) =>
  run(() => {
    tabHidden = hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })

describe('TimelineCarousel navigation', () => {
  it('goes to the next photo on a right tap and the previous one on a left tap', async () => {
    await renderCarousel()
    await tapNext()
    expect(activeYear()).toBe(SECOND)
    await tapPrevious()
    expect(activeYear()).toBe(FIRST)
  })

  it('loops both ways when tapping past either end', async () => {
    await renderCarousel()
    await tapPrevious()
    expect(activeYear()).toBe(LAST)
    await tapNext()
    expect(activeYear()).toBe(FIRST)
  })

  it('loops with the year arrows, which are never disabled', async () => {
    await renderCarousel()
    const previous = byLabel('story.previousYear')
    const next = byLabel('story.nextYear')
    expect(previous.disabled).toBe(false)
    await click(previous)
    expect(activeYear()).toBe(LAST)
    expect(next.disabled).toBe(false)
    await click(next)
    expect(activeYear()).toBe(FIRST)
  })

  it('loops on swipe and moves only one photo per swipe', async () => {
    await renderCarousel()
    await swipe(100, 200) // rightwards: previous
    expect(activeYear()).toBe(LAST)
    await swipe(200, 100)
    expect(activeYear()).toBe(FIRST)
    await swipe(200, 100)
    expect(activeYear()).toBe(SECOND)
  })

  it('exposes only the current photo and caption to screen readers, keeping every caption for height', async () => {
    const t = await renderCarousel()
    await tapNext()
    expect(exposedPhotos()).toEqual([timelineMoments[1].photo.src])
    expect(exposedCaptions()).toEqual([t(timelineMoments[1].captionKey)])
    expect(container.querySelectorAll('p')).toHaveLength(timelineMoments.length)
    expect(container.querySelector('[aria-live]')).toBeNull()
  })

  it('scrolls only the year row, never the page', async () => {
    await renderCarousel()
    scrollTo.mockClear()
    await tapNext()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo.mock.contexts[0].contains(yearButton(SECOND))).toBe(true)
    expect(scrollTo).toHaveBeenCalledWith({ left: 0, behavior: 'smooth' })
    expect(scrollIntoView).not.toHaveBeenCalled()
  })
})

describe('TimelineCarousel auto-advance', () => {
  it('advances every 10 seconds and returns to the first photo after the last', async () => {
    await renderCarousel()
    await wait(9999)
    expect(activeYear()).toBe(FIRST)
    await wait(1)
    expect(activeYear()).toBe(SECOND)
    for (const year of [...YEARS.slice(2), FIRST]) {
      await wait(10000)
      expect(activeYear()).toBe(year)
    }
  })

  for (const [name, change, landsOn] of [
    ['a right tap', tapNext, SECOND],
    ['a left tap', tapPrevious, LAST],
    ['a swipe', () => swipe(200, 100), SECOND],
    ['a year', () => click(yearButton(YEARS[3])), YEARS[3]],
    ['the next arrow', () => click(byLabel('story.nextYear')), SECOND],
  ]) {
    it(`restarts the full 10 seconds after ${name}`, async () => {
      await renderCarousel()
      await wait(9000)
      await change()
      await wait(9999)
      expect(activeYear()).toBe(landsOn)
      await wait(1)
      expect(activeYear()).toBe(YEARS[(YEARS.indexOf(landsOn) + 1) % YEARS.length])
    })
  }

  it('restarts the full 10 seconds after tapping the year already shown', async () => {
    await renderCarousel()
    await wait(9000)
    await click(yearButton(FIRST))
    await wait(9999)
    expect(activeYear()).toBe(FIRST)
    await wait(1)
    expect(activeYear()).toBe(SECOND)
  })

  for (const [name, fromX, toX, landsOn] of [
    ['a swipe to the next photo', 200, 100, SECOND],
    ['a swipe to the previous photo', 100, 200, LAST],
  ]) {
    it(`holds while a finger is down, so ${name} moves only once`, async () => {
      await renderCarousel()
      const zone = byLabel('gallery.nextPhotoLabel')
      await wait(9000)
      await touch(zone, 'touchstart', fromX)
      await wait(60000)
      expect(activeYear()).toBe(FIRST)
      await touch(zone, 'touchend', toX)
      expect(activeYear()).toBe(landsOn)
      await wait(9999)
      expect(activeYear()).toBe(landsOn)
      await wait(1)
      expect(activeYear()).toBe(YEARS[(YEARS.indexOf(landsOn) + 1) % YEARS.length])
    })
  }

  it('restarts the full 10 seconds when the browser cancels a touch', async () => {
    await renderCarousel()
    const zone = byLabel('gallery.nextPhotoLabel')
    await wait(9000)
    await touch(zone, 'touchstart', 200)
    await wait(60000)
    await touch(zone, 'touchcancel', 100)
    await wait(9999)
    expect(activeYear()).toBe(FIRST)
    await wait(1)
    expect(activeYear()).toBe(SECOND)
  })

  for (const language of ['en', 'zh']) {
    it(`stops with the pause button and resumes with the play button (${language})`, async () => {
      const t = await renderCarousel({ language })
      await click(byLabel('story.pauseSlideshow'))
      await wait(60000)
      expect(activeYear()).toBe(FIRST)
      expect(byLabel('story.playSlideshow').getAttribute('aria-label')).toBe(t('story.playSlideshow'))
      await click(byLabel('story.playSlideshow'))
      await wait(9999)
      expect(activeYear()).toBe(FIRST)
      await wait(1)
      expect(activeYear()).toBe(SECOND)
    })
  }

  it('waits while off screen', async () => {
    await renderCarousel({ onScreen: false })
    await wait(60000)
    expect(activeYear()).toBe(FIRST)
    await setIntersecting(true)
    await wait(9000)
    await setIntersecting(false)
    await wait(60000)
    expect(activeYear()).toBe(FIRST)
    await setIntersecting(true)
    await wait(10000)
    expect(activeYear()).toBe(SECOND)
  })

  it('waits while the tab is hidden', async () => {
    await renderCarousel()
    await wait(9000)
    await setTabHidden(true)
    await wait(60000)
    expect(activeYear()).toBe(FIRST)
    await setTabHidden(false)
    await wait(9999)
    expect(activeYear()).toBe(FIRST)
    await wait(1)
    expect(activeYear()).toBe(SECOND)
  })

  it('does not run under reduced motion, where taps still work', async () => {
    await renderCarousel({ reducedMotion: true })
    await wait(60000)
    expect(activeYear()).toBe(FIRST)
    expect(byLabel('story.pauseSlideshow')).toBeNull()
    await tapNext()
    expect(activeYear()).toBe(SECOND)
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: 'auto' })
  })
})
