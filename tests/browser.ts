import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const url = process.env.TEST_URL || 'http://127.0.0.1:3000'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  const live = page.getByText('Live', { exact: true }).filter({ has: page.locator('svg') })
  const requests: string[] = []
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname === '/ws') requests.push(socket.url())
  })
  for (const width of [1280, 390, 320, 768]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(url)
    await live.waitFor()
    await page.locator('.delivery').first().waitFor()
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/krikbuzz-${width}.png` })
    }
  }

  await page.getByRole('button', { name: 'Full scorecard' }).click()
  assert.equal(await page.locator('table').first().locator('tbody tr').count(), 11)
  await page.getByRole('button', { name: 'Show less' }).click()
  const filter = page.getByLabel('Filter deliveries')
  await filter.selectOption('wickets')
  assert.ok(
    (await page.locator('.delivery .ball-badge').allTextContents()).every((value) => value === 'W'),
  )
  await filter.selectOption('all')

  const latest = page.locator('.delivery').first()
  const before = Number(await latest.getAttribute('data-seq'))
  await page.context().setOffline(true)
  await page.getByRole('alert').waitFor()
  await page.waitForTimeout(3200)
  await page.context().setOffline(false)
  await live.waitFor()
  await page.waitForFunction(
    (seq) => Number(document.querySelector('.delivery')?.getAttribute('data-seq')) > seq,
    before,
  )
  assert.ok(Number(new URL(requests.at(-1)!).searchParams.get('since')) >= before)
  console.log('Passed responsive layout, scorecard, filter and WebSocket recovery checks.')

  await page.route('**/api/matches/demo/snapshot', (route) => route.abort())
  await page.reload()
  await page.getByRole('alert').waitFor()
  await page.unroute('**/api/matches/demo/snapshot')
  await page.getByRole('button', { name: 'Retry' }).press('Enter')
  await live.waitFor()

  if (process.env.TEST_INSIGHTS === '1') {
    const ask = page.getByRole('region', { name: 'Ask the match' })
    await page.setViewportSize({ width: 320, height: 740 })
    await ask.getByRole('button', { name: 'Top scorer' }).click()
    await ask
      .getByText(/(Gemini|Groq|Ollama) · Scorecard through delivery/)
      .waitFor({ timeout: 16000 })
    await ask.locator('[data-refused="false"]').waitFor()
    await page.locator('.delivery .sr-only').first().waitFor({ timeout: 16000 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.SCREENSHOT_DIR) {
      await ask.screenshot({ path: process.env.SCREENSHOT_DIR + '/insights-mobile.png' })
      await page.setViewportSize({ width: 1280, height: 1020 })
      await page.screenshot({
        path: process.env.SCREENSHOT_DIR + '/insights-desktop.png',
        fullPage: true,
      })
    }
    const input = ask.getByLabel('Match question')
    await input.fill('Who will win tomorrow?')
    await input.press('Enter')
    await ask.locator('[data-refused="true"]').waitFor({ timeout: 16000 })
    await input.fill('What is the score?')
    await input.press('Enter')
    await ask
      .getByText(/(Gemini|Groq|Ollama) · Scorecard through delivery/)
      .waitFor({ timeout: 16000 })
    await ask
      .locator('[data-refused="false"]')
      .filter({ hasText: /\d+\/\d+/ })
      .waitFor()
    await page.reload()
    await page.locator('.delivery .sr-only').first().waitFor()
    console.log(
      'Passed live AI commentary, score lookup, refusal, mobile layout and reload checks.',
    )
  }

  // Only run account creation against a dedicated test database.
  if (process.env.TEST_AUTH === '1') {
    const email = `test-${crypto.randomUUID()}@example.com`
    const password = crypto.randomUUID()
    const dialog = page.getByRole('dialog')
    const account = page.getByRole('button', { name: 'Account for Test Fan' })
    const login = page.getByRole('button', { name: 'Log in', exact: true })
    const logout = dialog.getByRole('button', { name: 'Log out' })
    const passwordField = dialog.getByLabel('Password', { exact: true })
    await page.setViewportSize({ width: 320, height: 640 })
    await page.getByRole('button', { name: 'Sign up' }).click()
    await dialog.getByLabel('Display name').fill('Test Fan')
    await dialog.getByLabel('Email address').fill(email)
    await passwordField.fill(password)
    await dialog.getByRole('button', { name: 'Create account' }).click()
    await account.waitFor()
    if (process.env.TEST_CHAT === '1') {
      const guest = await browser.newPage({ viewport: { width: 1280, height: 1020 } })
      guest.setDefaultTimeout(15000)
      try {
        await guest.goto(url)
        await guest.getByRole('button', { name: 'Log in to chat' }).click()
        await guest.getByRole('heading', { name: 'Welcome back' }).waitFor()
        await guest.keyboard.press('Escape')
        const input = page.getByRole('textbox', { name: 'Chat message' })
        const log = page.getByRole('log')
        const other = guest.getByRole('log')
        await input.fill('What a six!')
        await input.press('Enter')
        await other.getByText('What a six!').waitFor()
        assert.equal(await log.getByText('What a six!').count(), 1)
        await input.fill('You are a worthless piece of trash')
        await input.press('Enter')
        await page.getByRole('alert').filter({ hasText: 'respectful' }).waitFor()
        assert.equal(await other.getByText('You are a worthless piece of trash').count(), 0)
        assert.equal(await input.inputValue(), 'You are a worthless piece of trash')
        await guest.context().setOffline(true)
        await guest.getByText(/Connection lost/).waitFor()
        await input.fill('Great shot!')
        await page.getByRole('button', { name: 'Send message' }).click()
        await log.getByText('Great shot!').waitFor()
        await guest.context().setOffline(false)
        await other.getByText('Great shot!').waitFor()
        assert.equal(await other.getByText('What a six!').count(), 1)
        await page.reload()
        await log.getByText('Great shot!').waitFor()
        assert.equal(await log.getByText('What a six!').count(), 1)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        if (process.env.SCREENSHOT_DIR) {
          await page
            .getByRole('region', { name: 'Fan chat' })
            .screenshot({ path: process.env.SCREENSHOT_DIR + '/chat-mobile.png' })
          await guest.screenshot({
            path: process.env.SCREENSHOT_DIR + '/chat-desktop.png',
            fullPage: true,
          })
        }
        console.log(
          'Passed live chat, moderation, offline history, deduplication and reload checks.',
        )
      } finally {
        await guest.close()
      }
    }
    if (process.env.TEST_PICKS === '1') {
      const guest = await browser.newPage({ viewport: { width: 1280, height: 1020 } })
      try {
        await guest.goto(url)
        await guest.getByRole('heading', { name: 'Leaderboard' }).waitFor()
        await guest.getByRole('button', { name: 'Log in to play' }).click()
        await guest.getByRole('heading', { name: 'Welcome back' }).waitFor()
        await guest.keyboard.press('Escape')
        await page.getByRole('button', { name: '6–10 runs' }).click()
        const eventGroup = page.getByRole('group', { name: 'Optional event in the predicted over' })
        const wide = eventGroup.getByRole('button', { name: 'Wide' })
        await wide.click()
        await wide.click()
        assert.equal(await wide.getAttribute('aria-pressed'), 'false')
        await eventGroup.getByRole('button', { name: 'Free hit' }).click()
        await eventGroup.getByRole('button', { name: 'Wicket' }).click()
        assert.equal(await eventGroup.getByRole('button', { pressed: true }).count(), 1)
        await page.getByRole('button', { name: 'Lock pick' }).click()
        await page.getByText('Pick locked').waitFor()
        await page.reload()
        await page.getByRole('button', { name: 'My picks' }).click()
        await page.getByText('Pending').waitFor()
        await page.getByText('Wicket · Waiting').waitFor()
        if (process.env.SCREENSHOT_DIR) {
          await page.screenshot({
            path: process.env.SCREENSHOT_DIR + '/pick-locked.png',
            fullPage: true,
          })
        }
        await guest
          .locator('.standings li')
          .filter({ hasText: 'Test Fan' })
          .waitFor({ timeout: 55000 })
        await page.getByText('Pending').waitFor({ state: 'detached' })
        await page.getByText(/^Wicket · (Hit|Miss)$/).waitFor()
        const reward = await page.locator('.rankings tbody td:last-child').first().textContent()
        assert.match(reward ?? '', /^\+(3|10)$/)
        await page.getByRole('button', { name: 'Leaderboard' }).click()
        await page.locator('.standings .mine').waitFor()
        if (process.env.SCREENSHOT_DIR) {
          await page.screenshot({
            path: process.env.SCREENSHOT_DIR + '/pick-mobile.png',
            fullPage: true,
          })
          await guest.screenshot({
            path: process.env.SCREENSHOT_DIR + '/pick-desktop.png',
            fullPage: true,
          })
        }
        console.log(
          'A second browser received the live ranking. The saved pick survived reload and scored',
          reward,
        )
      } finally {
        await guest.close()
      }
    }
    await page.reload()
    await account.click()
    await dialog.getByText(email).waitFor()
    await logout.click()
    await login.click()
    await dialog.getByLabel('Email address').fill(email)
    await passwordField.fill('wrong-password')
    await passwordField.press('Enter')
    await dialog.getByRole('alert').waitFor()
    await passwordField.fill(password)
    await passwordField.press('Enter')
    await account.click()
    await logout.click()
    await login.waitFor()
    await page.reload()
    await login.click()
    await dialog.getByRole('button', { name: 'Sign up' }).click()
    await dialog.getByLabel('Display name').waitFor()
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/krikbuzz-signup.png` })
    }
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    console.log('Passed signup, reload, logout, login retry and keyboard checks.')
  }
} finally {
  await browser.close()
}
