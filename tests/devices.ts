import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import express from 'express'
import { chromium } from 'playwright'
import * as webpush from 'web-push'
import { createApp } from '../server/app.ts'
import { createAlerts } from '../server/alerts.ts'
import { openDatabase } from '../server/db/database.ts'
import { createHub } from '../server/hub.ts'
import { advance } from '../server/simulator.ts'

// Real app, service worker and browser. Simulate only the permission-gated APIs.
const db = await openDatabase(undefined, 'memory://')
const hub = createHub(db)
const alerts = createAlerts(db, webpush.generateVAPIDKeys(), async () => {
  throw Error('No external pushes in tests')
})
const app = createApp(db, hub.publish, {
  alerts,
  generate: async (_, input) => {
    const { facts } = JSON.parse(input)
    return { provider: 'Ollama', answer: facts.battingTeam + ' ' + facts['[score]'] }
  },
})
app.use(express.static('dist'))
const server = createServer(app)
hub.attach(server)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const addr = server.address()
assert.ok(addr && typeof addr === 'object')
const origin = 'http://127.0.0.1:' + addr.port
const browser = await chromium.launch({ channel: 'chrome' })
try {
  await advance(db, true, hub.publish)
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } })
  page.setDefaultTimeout(8000)
  const context = page.context()
  await context.addInitScript(
    (data) => {
      class Speech {
        onresult!: (result: unknown) => void
        onerror!: (result: unknown) => void
        start() {
          if (sessionStorage.getItem('micDenied')) this.onerror({ error: 'not-allowed' })
          else
            setTimeout(
              () => this.onresult({ results: [[{ transcript: 'What is the score?' }]] }),
              50,
            )
        }
        abort() {}
      }
      Object.defineProperty(window, 'SpeechRecognition', { value: Speech })
      Object.defineProperty(window.speechSynthesis, 'speak', {
        value: (utterance: SpeechSynthesisUtterance) => {
          sessionStorage.setItem('spoken', utterance.text)
          utterance.onend?.(new Event('end') as SpeechSynthesisEvent)
        },
      })
      const device = {
        toJSON: () => data,
        unsubscribe: async () => {
          sessionStorage.removeItem('sub')
          return true
        },
      }
      Object.defineProperty(Notification, 'requestPermission', { value: async () => 'granted' })
      Object.defineProperty(PushManager.prototype, 'getSubscription', {
        value: async () => (sessionStorage.getItem('sub') ? device : null),
      })
      Object.defineProperty(PushManager.prototype, 'subscribe', {
        value: async () => {
          sessionStorage.setItem('sub', 'yes')
          return device
        },
      })
    },
    {
      endpoint: 'https://fcm.googleapis.com/fcm/send/fake',
      keys: {
        auth: randomBytes(16).toString('base64url'),
        p256dh: webpush.generateVAPIDKeys().publicKey,
      },
    },
  )

  await page.goto(origin)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const latest = page.locator('.delivery').first()
  await latest.waitFor()
  const snapshots = await page.evaluate(async () => {
    const keys = await caches.keys()
    const files = await (
      await caches.open(keys.find((k) => k.startsWith('krikbuzz-shell-'))!)
    ).keys()
    return files.map((r) => new URL(r.url).pathname)
  })
  assert.ok(snapshots.includes('/index.html') && snapshots.includes('/icon-512.png'))
  assert.ok(!snapshots.some((path) => path.startsWith('/api/')))
  const cdp = await context.newCDPSession(page)
  const manifest = await cdp.send('Page.getAppManifest')
  assert.deepEqual(manifest.errors, [])
  assert.equal(JSON.parse(manifest.data!).display, 'standalone')
  await button('Ask by voice').click()
  await button('Read aloud').click()
  assert.match(
    (await page.evaluate(() => sessionStorage.getItem('spoken'))) ?? '',
    /India \d+\/\d+/,
  )
  await page.evaluate(() => sessionStorage.setItem('micDenied', 'yes'))
  await button('Ask by voice').click()
  await page.getByText(/Microphone permission denied/).waitFor()
  await page.getByLabel('Match question').fill('What is the score?')
  await button('Ask question').click()
  await button('Read aloud').waitFor()
  console.log('Voice transcript, spoken response and denied microphone fallback passed.')

  await button('Sign up').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Display name').fill('Demo fan')
  await dialog.getByLabel('Email address').fill('test@example.com')
  await dialog.getByLabel('Password', { exact: true }).fill(crypto.randomUUID())
  await button('Create account').click()
  await button('Account for Demo fan').waitFor()
  await button('Wicket alerts').click()
  await button('Notify me this game').click()
  await page.getByRole('button', { name: 'Wicket alerts', pressed: true }).waitFor()
  assert.equal((await db.query('SELECT game FROM wicket_alerts')).length, 1)
  await page.reload()
  await page.getByRole('button', { name: 'Wicket alerts', pressed: true }).click()
  await button('Turn off alerts').click()
  await page.getByRole('button', { name: 'Wicket alerts', pressed: false }).waitFor()
  assert.equal((await db.query('SELECT game FROM wicket_alerts')).length, 0)

  const worker = context.serviceWorkers()[0]
  const shown = await worker.evaluate(async () => {
    const sw = self as unknown as {
      registration: ServiceWorkerRegistration
      PushEvent: new (event: string, init: { data: string }) => Event
    }
    let title = ''
    sw.registration.showNotification = async (value) => {
      title = value
    }
    // Synthetic push events cannot extend a real worker lifetime.
    const event = new sw.PushEvent('push', {
      data: JSON.stringify({ title: 'Wicket!', body: 'Bowled', seq: 1 }),
    })
    Object.defineProperty(event, 'waitUntil', { value: () => {} })
    self.dispatchEvent(event)
    return title
  })
  assert.equal(shown, 'Wicket!')
  console.log('Alert opt-in, reload, opt-out and service worker push rendering passed.')
  await advance(db, true, hub.publish)
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('krikbuzz.demo.v2')!).seq === 2)
  const saved = await page.locator('.batting-side').innerText()
  if (process.env.SCREENSHOT_DIR)
    await page.screenshot({
      path: process.env.SCREENSHOT_DIR + '/device-tools.png',
      fullPage: true,
    })
  await context.setOffline(true)
  await page.getByRole('alert').waitFor()
  await page.reload()
  await page.getByText(/Last delivery/).waitFor()
  assert.equal(await page.locator('.batting-side').innerText(), saved)
  assert.equal(await latest.getAttribute('data-seq'), '2')
  await button('Full scorecard').click()
  assert.equal(await page.locator('table').first().locator('tbody tr').count(), 11)
  assert.equal(await page.getByLabel('Chat message').count(), 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (process.env.SCREENSHOT_DIR)
    await page.screenshot({ path: process.env.SCREENSHOT_DIR + '/offline-card.png' })
  await advance(db, true, hub.publish)
  await context.setOffline(false)
  await page.locator('.delivery[data-seq="3"]').waitFor()
  await button('Account for Demo fan').waitFor()
  console.log(
    'Manifest, cached assets, offline reload, saved full scorecard and reconnection passed.',
  )
} finally {
  await browser.close()
  hub.close()
  server.close()
  await db.close()
}
