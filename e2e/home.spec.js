import { expect, test } from './fixtures.js'

test('the home page opens without the API', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle(/Yong Kheng & Jessica/)
  await expect(page.locator('#root')).not.toBeEmpty()
})

test('other servers are out of reach, also on this computer', async ({ page }) => {
  await page.goto('/')
  for (const url of ['http://localhost:3000/', 'https://api.awense.com/connectivity']) {
    const reached = await page.evaluate((u) => fetch(u, { mode: 'no-cors' }).then(() => true, () => false), url)
    expect(reached, url).toBe(false)
  }
})
