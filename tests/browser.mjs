import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { provisionRuntime } from '../scripts/runtime-role.mjs'
import { otp } from '../lib/security.mjs'
import { unseal } from '../lib/db.mjs'
import { testDatabase } from './database.mjs'
import { pool, query, one, migrate, hash, random } from '../lib/db.mjs'
const db = await testDatabase(55446)
let web
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
try {
  await migrate()
  const runtimeURL = await provisionRuntime(random())
  const code = random(),
    admin = { name: 'QA admin', email: 'admin@example.invalid', password: random(), code }
  await query(
    "update settings set setup_digest=$1,setup_expires=now()+interval '10 minutes',heartbeat=now()",
    [hash(code)],
  )
  await query('update sources set enabled=false')
  await query("update sources set enabled=true,state='ok',last_ok=now(),snapshot=$1 where id='gsfc'", [
    JSON.stringify([
      {
        title: 'Test tender notice',
        sourceId: 'T-1',
        buyer: 'Test entity',
        url: 'https://example.invalid',
        type: 'tender',
      },
    ]),
  ])
  const origin = 'http://127.0.0.1:3111'
  web = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '-p', '3111', '-H', '127.0.0.1'],
    {
      env: { ...process.env, DATABASE_URL: runtimeURL, COOKIE_INSECURE: '1', RADAR_ORIGIN: origin },
      stdio: 'inherit',
    },
  )
  for (let i = 0; i < 100; i++) {
    const r = await fetch(origin + '/api/health').catch(() => null)
    if (r?.ok) break
    await wait(150)
  }
  const errors = []
  const page = await browser.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', async (r) => {
    if (r.status() >= 400 && r.status() !== 401 && r.url().includes('/api/'))
      console.error(r.url(), r.status(), await r.text())
  })
  const response = await page.goto(origin)
  const csp = response.headers()['content-security-policy']
  assert.match(csp, /script-src 'nonce-/)
  assert.ok(!csp.split('script-src ')[1].split(';')[0].includes('unsafe-inline'))
  assert.notEqual(csp, (await fetch(origin)).headers.get('content-security-policy'))
  for (const [key, value] of Object.entries(admin))
    await page.locator('input[name="' + key + '"]').fill(value)
  await page.getByRole('button', { name: 'Create admin account' }).click()
  await page.getByText('Public notice checks').waitFor()
  await page.getByRole('button', { name: 'Dashboard updates · Live' }).waitFor()
  const replay = await fetch(origin + '/api/activate', {
    method: 'POST',
    headers: { 'x-radar': '1' },
    body: JSON.stringify(admin),
  })
  assert.equal(replay.status, 403)
  assert.equal((await one('select count(*) from accounts')).count, '1')
  if (process.env.TEST_SHOTS) await page.screenshot({ path: '.runtime/dashboard.png', fullPage: true })
  await page.locator('.scanGrid button').first().click()
  await page.getByText('Test tender notice', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const title = 'SS 316L sheet ' + Date.now()
  const field = (name) => page.locator('dialog [name="' + name + '"]')
  await btn('Add lead').click()
  await field('title').fill(title)
  await field('buyer').fill('Example Co')
  await field('delivery').fill('Vatva GIDC')
  await field('original').fill('Please quote for 1 sheet')
  await btn('Save record').click()
  await btn(title).click()
  await page.getByText('Confirm the buyer still needs material').first().waitFor()
  await field('note').fill('Internal inspection')
  await field('stage').selectOption('Reviewing')
  await btn('Save follow-up').click()
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await btn(title).click()
  await page.getByText('Internal inspection').waitFor()
  const download = async (name) => {
    const file = page.waitForEvent('download', { timeout: 25000 })
    await page.getByText(name, { exact: true }).first().click()
    const content = readFileSync(await (await file).path())
    assert.equal(content.subarray(0, 5).toString(), '%PDF-')
  }
  await download('Download PDF')
  await btn('Update record').click()
  await field('delivery').fill('Sanand')
  await field('verified').check()
  await btn('Save record').click()
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await btn('Filters').click()
  await page.getByLabel('Grade', { exact: true }).selectOption('316L')
  await page.getByLabel('View name').fill('My grade watch')
  await btn('Save view').click()
  await page.locator('.viewName').filter({ hasText: 'My grade watch' }).waitFor()
  await page.getByRole('button', { name: /Show \d+ records/ }).click()
  const downloadCsv = page.waitForEvent('download')
  await btn('Export CSV').click()
  const csv = readFileSync(await (await downloadCsv).path(), 'utf8')
  assert.ok(csv.includes(title) && csv.includes('Sanand'))
  await btn('Private Leads').click()
  await btn('Import email').click()
  const mail = {
    name: 'export.eml',
    mimeType: 'message/rfc822',
    buffer: Buffer.from(
      'Message-ID: <jd-2345@example.invalid>\r\nFrom: Justdial <leads@justdial.com>\r\nSubject: Metal requirement\r\n\r\nName: Test company\r\nRequirement: SS 304 pipe\r\nDelivery Location: Vatva GIDC',
    ),
  }
  await page.locator('input[name=messages]').setInputFiles([mail, mail])
  await btn('Import messages').click()
  await page.getByText(/Already imported/).waitFor()
  await page.getByText(/Enquiry · confirm availability/).waitFor()
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
  await btn('SS 304 pipe').waitFor()
  await btn('Reports').click()
  await download('Generate PDF')
  await btn('Source Health').click()
  await page.getByText('IIT Gandhinagar', { exact: true }).first().waitFor()
  await btn('Deadline Calendar').click()
  await btn('Next month').click()
  await btn('Overview').click()
  for (const width of [1440, 1100, 821, 390, 320]) {
    await page.setViewportSize({ width, height: 860 })
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  // Two independently authenticated browser contexts. All rows are in the disposable test database.
  const second = await browser.newPage()
  second.setDefaultTimeout(8000)
  second.on('pageerror', (e) => errors.push(e.message))
  let streamAttempts = 0
  await second.route('**/api/live', (route) =>
    ++streamAttempts === 1 ? route.fulfill({ status: 204 }) : route.continue(),
  )
  await second.goto(origin)
  await second.locator('input[name=email]').fill(admin.email)
  await second.locator('input[name=password]').fill(admin.password)
  await second.getByRole('button', { name: 'Sign in', exact: true }).click()
  await second.getByRole('button', { name: 'Dashboard updates · Live' }).waitFor()
  assert.ok(streamAttempts >= 2, 'A permanently closed first stream must be retried')
  const unique = 'SS 304 plate live check'
  const start = Date.now()
  const imported = await page.request.post(origin + '/api/import', {
    headers: { 'X-Radar': '1' },
    data: {
      record: {
        buyer: 'Temporary workshop',
        source: 'call',
        sourceId: 'live-test',
        title: unique,
        delivery: 'Sanand',
        channel: 'Direct',
        type: 'enquiry',
        original: 'Please quote for 1 plate',
      },
    },
  })
  assert.equal(imported.status(), 200)
  const lead = (await imported.json()).id
  await second.getByRole('button', { name: unique, exact: true }).waitFor()
  const latency = Date.now() - start
  assert.ok(latency < 6000)
  console.log('Second browser received the new lead in ' + latency + ' ms')
  await second.getByRole('button', { name: unique, exact: true }).click()
  const update = await page.request.post(origin + '/api/update/' + lead, {
    headers: { 'X-Radar': '1' },
    data: { version: 1, action: 'Verify the next shift' },
  })
  assert.equal(update.status(), 200)
  await second.getByText(/This lead changed while/).waitFor()
  assert.ok(await second.getByRole('button', { name: 'Save follow-up' }).isDisabled())
  await second.keyboard.press('Escape')
  await btn('Action queue').click()
  await page.getByRole('button', { name: /^Unassigned ·/ }).click()
  const card = page.locator('article.task').filter({ hasText: unique })
  await card.getByRole('button', { name: 'Assign to me' }).click()
  await page.getByRole('button', { name: /^My queue · 1/ }).click()
  await card.getByRole('button', { name: 'Remind in 1 hour' }).click()
  await card.getByText(/Follow-up ·/).waitFor()
  await btn('Deadline Calendar').click()
  const calendarDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: /Export calendar \(/ }).click()
  const ics = readFileSync(await (await calendarDownload).path(), 'utf8')
  assert.match(ics, /BEGIN:VCALENDAR/)
  assert.match(ics, /BEGIN:VEVENT/)
  assert.ok(!ics.includes(unique))
  assert.doesNotMatch(ics, /Temporary workshop|Sanand/)
  await btn('Notifications').click()
  await btn('Mark all read').click()
  await page.getByText('Unread (0)', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('button.account').click()
  await btn('Revoke').click()
  await second.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
  await second.close()
  await btn('Set up authenticator').click()
  await field('current').fill(admin.password)
  await btn('Show QR code').click()
  await page.locator('dialog img.qr').waitFor()
  const pending = await one('select pending_seed from sessions where pending_seed is not null')
  const codeForTest = otp(unseal(pending.pending_seed), Math.floor(Date.now() / 30000))
  await field('code').fill(codeForTest)
  await btn('Verify and enable').click()
  const backup = await page.locator('.backupCodes code').first().innerText()
  await btn('I’ve saved my recovery codes').click()
  await btn('Sign out').click()
  await page.locator('input[name=email]').fill(admin.email)
  await page.locator('input[name=password]').fill(admin.password)
  await btn('Sign in').click()
  await page.locator('input[name=code]').fill(backup)
  await btn('Sign in').click()
  await page.getByRole('button', { name: 'Dashboard updates · Live' }).waitFor()
  await page.locator('button.account').click()
  await page.getByText('9 single-use recovery codes left.').waitFor()
  await page.keyboard.press('Escape')
  console.log(
    'CSP nonce, live conflict detection, task assignment, alerts, revocation, authenticator and recovery login passed',
  )
  const beforeOffline = await page.request.get(origin + '/api/dashboard')
  const { user } = await beforeOffline.json()
  await query("update sessions set expires=now()+interval '5 seconds' where id=$1", [user.session])
  await page.reload()
  await page.getByRole('button', { name: 'Dashboard updates · Live' }).waitFor()
  await page.getByRole('button', { name: unique, exact: true }).waitFor()
  await page.context().setOffline(true)
  await page.getByText(/Connection lost. Showing records/).waitFor()
  await btn('Sign in').waitFor()
  assert.ok(!(await page.locator('body').innerText()).includes('Temporary workshop'))
  console.log('Closed stream recovery and offline privacy timeout passed')
  assert.deepEqual(errors, [])
  console.log(
    'Browser import, workflow, history, record edits, export, lead & report PDF, health, calendar and responsive views passed',
  )
} finally {
  await browser.close()
  if (web && web.exitCode === null) {
    const stopped = once(web, 'exit')
    web.kill('SIGTERM')
    await stopped
  }
  await pool().end()
  await db.stop()
}
