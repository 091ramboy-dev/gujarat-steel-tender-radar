import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { cluster } from '../scripts/local.mjs'
import { pool, query, one, migrate, hash, random } from '../lib/db.mjs'
const db = await cluster('ui-' + process.pid, 55446)
let web
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
try {
  await migrate()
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
    { env: { ...process.env, COOKIE_INSECURE: '1' }, stdio: 'inherit' },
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
  await page.goto(origin)
  for (const [key, value] of Object.entries(admin))
    await page.locator('input[name="' + key + '"]').fill(value)
  await page.getByRole('button', { name: 'Create admin account' }).click()
  await page.getByText('Public notice checks').waitFor()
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
