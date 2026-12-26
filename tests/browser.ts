import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const url = process.env.TEST_URL || 'http://127.0.0.1:3000'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  for (const width of [1280, 390, 320, 768]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(url)
    await page.getByText('Server online').waitFor({ timeout: 8000 })
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/krikbuzz-${width}.png` })
    }
  }

  // Simulate losing the API, then restore it to verify the retry button.
  await page.route('**/api/health', (route) => route.abort())
  await page.getByRole('button', { name: 'Check connection' }).click()
  await page.getByText('Server unreachable').waitFor()
  await page.unroute('**/api/health')
  await page.getByRole('button', { name: 'Try again' }).press('Enter')
  await page.getByText('Server online').waitFor()
  console.log('Passed responsive layout, API failure and keyboard retry checks.')
} finally {
  await browser.close()
}
