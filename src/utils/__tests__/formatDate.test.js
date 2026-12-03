import { describe, expect, it } from 'vitest'
import { formatDate } from '../formatDate.js'

const NOON_15_JUNE = new Date(2026, 5, 15, 12, 30).getTime()

describe('formatDate', () => {
  it('returns nothing when there is no date', () => {
    expect(formatDate(null, 'en')).toBe('')
  })

  it('follows the chosen language', () => {
    expect(formatDate(NOON_15_JUNE, 'en')).toMatch(/15 Jun 2026/)
    expect(formatDate(NOON_15_JUNE, 'zh')).toMatch(/2026年6月15日/)
  })
})
