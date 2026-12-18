import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { createHmac } from 'node:crypto'
import { testDatabase } from './database.mjs'
import { initialize, random, query, one, pool, unseal, addUser } from '../lib/db.mjs'
import { otp, base32 } from '../lib/security.mjs'
import { ingest } from '../lib/leads.mjs'
import { resetBus } from '../lib/live.mjs'
import { GET, POST } from '../app/api/[...path]/route.js'
const user = { email: 'team@example.invalid', password: random() }
const reader = { email: 'public@example.invalid', password: random() }
const site = 'https://example.invalid'
const privateItem = {
  title: 'SS 304 sheet',
  buyer: 'Confidential',
  original: 'Please quote one sheet',
  delivery: 'Sanand',
  source: 'call',
  sourceId: 'SEC1',
  channel: 'Direct',
  type: 'enquiry',
}
let db, cookie, readCookie
const api = async (path, body, auth = cookie, headers = {}) => {
  const post = body !== undefined
  const url = new URL('/api/' + path, site)
  const req = new Request(url, {
    method: post ? 'POST' : 'GET',
    headers: { cookie: auth || '', origin: site, 'x-radar': '1', ...headers },
    body: post ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  })
  return (post ? POST : GET)(req, { params: { path: path.split('/') } })
}
const login = async (credentials) => {
  const r = await api('login', credentials, '')
  assert.equal(r.status, 200)
  return r.headers.get('set-cookie').split(';')[0]
}
before(async () => {
  db = await testDatabase(55447)
  process.env.RADAR_ORIGIN = site
  process.env.INTEGRATION_SECRETS = JSON.stringify({ hooks: { website: 'testing-key' } })
  await initialize()
  await addUser('Team', user.email, 'staff', user.password)
  await addUser('Viewer', reader.email, 'viewer', reader.password)
  cookie = await login(user)
  readCookie = await login(reader)
})
after(async () => {
  await resetBus()
  await pool().end()
  await db.stop()
})

test('Origin, cross-site requests, oversized JSON, malformed inputs, and anonymous streams are rejected', async () => {
  assert.match(cookie, /^__Host-radar=[a-f0-9]{64}$/)
  assert.equal((await api('login', user, '', { origin: 'https://unrelated.invalid' })).status, 403)
  assert.equal((await api('login', user, '', { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await api('login', 'x'.repeat(4500), '')).status, 413)
  assert.equal((await api('login', '{', '')).status, 400)
  assert.equal((await api('import', '{', '')).status, 401)
  assert.equal((await api('live', undefined, '')).status, 401)
  assert.equal((await api('live', undefined, cookie, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await api('import', {}, readCookie)).status, 403)
  assert.equal((await api('mfa/begin', { current: 'bad' })).status, 403)
  assert.equal((await api('source/gmail', {})).status, 403)
})
test('Stream invalidations use only role-scoped signals, ignore rollbacks and revoke immediately', async () => {
  const open = async (auth) => {
    const r = await api('live', undefined, auth)
    assert.equal(r.status, 200)
    assert.match(r.headers.get('content-type'), /text\/event-stream/)
    const stream = r.body.getReader()
    const recv = async () => {
      let timer
      try {
        const { value } = await Promise.race([
          stream.read(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('Missing signal')), 3500)
          }),
        ])
        return new TextDecoder().decode(value)
      } finally {
        clearTimeout(timer)
      }
    }
    assert.match(await recv(), /event: ready/)
    assert.match(await recv(), /event: pulse/)
    return { recv, stream }
  }
  const session = await login(user),
    s = await open(session),
    viewer = await open(readCookie)
  const client = await pool().connect()
  try {
    const staffEvent = s.recv()
    const publicEvent = viewer.recv()
    await client.query('begin')
    await client.query("update sources set minutes=minutes where id='iit'")
    await client.query('rollback')
    await ingest(privateItem, 'staff')
    assert.equal(await staffEvent, 'event: changed\ndata: 1\n\n')
    assert.equal(await Promise.race([publicEvent, wait(150, 'quiet')]), 'quiet')
    await query("update sources set minutes=minutes where id='iit'")
    assert.equal(await publicEvent, 'event: changed\ndata: 1\n\n')
    await s.recv()
    const revoked = s.recv()
    await api('logout', {}, session)
    assert.equal(await revoked, 'event: revoked\ndata: 1\n\n')
    assert.equal((await api('dashboard', undefined, session)).status, 401)
  } finally {
    client.release()
    await s.stream.cancel()
    await viewer.stream.cancel()
  }
})
test('Concurrent lead updates cannot overwrite another assignment or a newer revision', async () => {
  const r = await ingest({ ...privateItem, sourceId: 'record-2' }, 'staff')
  const before = await one('select version from leads where id=$1', [r.id])
  const result = await Promise.all(
    ['One', 'Two'].map((action) => api('update/' + r.id, { version: before.version, action })),
  )
  assert.deepEqual(result.map((r) => r.status).sort(), [200, 409])
  const edit = await api('import', {
    record: { ...privateItem, sourceId: 'record-2', title: 'A different title' },
    editing: { id: r.id, version: before.version },
  })
  assert.equal(edit.status, 409)
  const fresh = await one('select * from leads where id=$1', [r.id])
  assert.equal(fresh.record.title, privateItem.title)
  assert.equal((await api('update/' + r.id, { note: 'Checked', version: fresh.version })).status, 200)
  assert.equal((await api('update/' + r.id, { action: 'Override', version: fresh.version })).status, 409)
})
test('Read receipts are account-specific and follow the user across devices', async () => {
  const other = await login(user)
  await api('read-alerts', { events: ['source:iit:Failed:123'] })
  assert.deepEqual((await (await api('dashboard', undefined, other)).json()).seen, ['source:iit:Failed:123'])
  assert.deepEqual((await (await api('dashboard', undefined, readCookie)).json()).seen, [])
  const data = await (await api('security')).json()
  assert.ok(data.sessions.every((v) => !v.token && !v.pending_seed && !v.pass))
  const target = data.sessions.find((v) => !v.current)
  assert.equal((await api('revoke/' + target.id, {}, readCookie)).status, 200)
  assert.equal((await api('dashboard', undefined, other)).status, 200)
  await api('revoke/' + target.id, {})
  assert.equal((await api('dashboard', undefined, other)).status, 401)
})
test('Authenticator pairing verifies an RFC 6238 code, protects the secret and rejects repeated codes', async () => {
  const vector = Buffer.from('12345678901234567890')
  assert.equal(otp(vector, 1), '287082')
  assert.equal(base32(vector), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  const alternate = await login(user)
  const input = { current: user.password }
  const r = await api('mfa/begin', input)
  const start = await r.json()
  assert.match(start.qr, /^data:image\/png;base64,/)
  assert.equal(start.key.length, 32)
  assert.equal((await api('mfa/confirm', { ...input, code: 'invalid' })).status, 403)
  const seed = unseal(
    (await one('select pending_seed from sessions where pending_seed is not null')).pending_seed,
  )
  assert.equal(base32(seed), start.key)
  const step = Math.floor(Date.now() / 30000)
  const confirm = await api('mfa/confirm', { ...input, code: otp(seed, step - 1) })
  assert.equal(confirm.status, 200)
  const { codes } = await confirm.json()
  assert.equal(codes.length, 10)
  const dbUser = await one('select totp,recovery from accounts where email=$1', [user.email])
  assert.equal(dbUser.totp.includes(seed), false)
  assert.ok(dbUser.recovery.every((v) => v.length === 64 && !codes.includes(v)))
  assert.equal((await api('dashboard', undefined, alternate)).status, 401)
  assert.equal((await api('login', user, '')).status, 401)
  const concurrent = await Promise.all([1, 2].map(() => api('login', { ...user, code: otp(seed, step) }, '')))
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 401])
  await login({ ...user, code: codes[0] })
  assert.equal((await api('login', { ...user, code: codes[0] }, '')).status, 401)
  const sec = await (await api('security')).json()
  assert.equal(sec.remaining, 9)
  assert.equal((await api('password', { ...input, next: random() })).status, 403)
  const replacement = await (await api('mfa/replace', { ...input, code: codes[1] })).json()
  assert.equal((await api('login', { ...user, code: codes[2] }, '')).status, 401)
  assert.equal((await api('mfa/disable', { ...input, code: replacement.codes[0] })).status, 200)
  const dashboard = await (await api('dashboard')).text()
  assert.ok(!dashboard.includes(start.key) && !dashboard.includes(codes[0]))
})
test('A stale browser tab cannot read, edit or sign out a replacement session', async () => {
  const stale = (await (await api('dashboard', undefined, readCookie)).json()).user
  const current = (await (await api('dashboard', undefined, cookie)).json()).user
  assert.ok(current.validMs > 0 && current.validMs <= 3600000)
  const header = { 'X-Radar-Session': stale.session }
  assert.equal((await api('dashboard', undefined, cookie, header)).status, 401)
  assert.equal((await api('views', { name: 'Stale edit' }, cookie, header)).status, 401)
  const logout = await api('logout', {}, cookie, header)
  assert.equal(logout.status, 401)
  assert.equal(logout.headers.has('set-cookie'), false)
  assert.equal((await api('security', undefined, cookie, { 'X-Radar-Session': current.session })).status, 200)
  assert.equal((await api('security', undefined, '', { 'X-Radar-Session': current.session })).status, 401)
})
test('Inactive sessions expire and a missing session cannot refresh itself', async () => {
  const temp = await login(reader)
  const id = (await (await api('dashboard', undefined, temp)).json()).user.session
  await query("update sessions set last_seen=now()-interval '61 minutes' where id=$1", [id])
  assert.equal((await api('touch', {}, temp)).status, 401)
  assert.equal((await api('dashboard', undefined, temp)).status, 401)
})
test('Replaying an older signed delivery does not roll back a changed request', async () => {
  await query("update sources set enabled=true where id='website'")
  const relay = async (title) => {
    const body = { ...privateItem, title, request: true }
    const stamp = String(Math.floor(Date.now() / 1000))
    const sig = createHmac('sha256', 'testing-key')
      .update(stamp + '.' + JSON.stringify(body))
      .digest('hex')
    return api('hooks/website', body, '', {
      'x-radar-timestamp': stamp,
      'x-radar-signature': 'sha256=' + sig,
    })
  }
  await relay('SS 304')
  await relay('SS 304 sheets')
  assert.equal(await (await relay('SS 304')).text(), 'Already received')
  assert.equal((await one("select count(*) from revisions where source='website'")).count, '2')
})
test('Repeated password failures are rate limited', async () => {
  const credentials = { email: 'unknown@example.invalid', password: 'unused' }
  for (let i = 0; i < 8; i++) assert.equal((await api('login', credentials, '')).status, 401)
  assert.equal((await api('login', credentials, '')).status, 429)
})

import { calendarFile } from '../lib/calendar.mjs'
test('Dashboard payload excludes raw enquiries, contacts and OCR text while authorized search and history retain them', async () => {
  const r = await ingest(
    {
      ...privateItem,
      sourceId: 'secure-weave',
      contact: 'Test buyer route',
      original: 'Private business message 77',
      pages: [{ ocr: true, text: 'Delivery terms reference docs-999', label: 'Original' }],
    },
    'staff',
  )
  const dashboard = await (await api('dashboard')).text()
  assert.doesNotMatch(dashboard, /Test buyer route|Private business message 77|docs-999/)
  for (const term of ['Test buyer route', 'docs-999']) {
    const visible = await (await api('search', { term })).json()
    assert.ok(visible.ids.includes(r.id))
    assert.deepEqual((await (await api('search', { term }, readCookie)).json()).ids, [])
  }
  assert.equal((await api('history/' + r.id, undefined, readCookie)).status, 404)
  assert.equal((await (await api('history/' + r.id)).json()).lead.contact, 'Test buyer route')
})
test('Saved views are encrypted and scoped to one account', async () => {
  const v = {
    name: 'Sheet checks',
    tab: 'Overview',
    filters: { search: 'Private preference 44', grade: '304' },
    calendar: false,
    scope: '',
    sort: 'fit',
  }
  assert.equal((await api('views', v)).status, 200)
  const { content, id } = await one('select * from saved_views where email=$1', [user.email])
  assert.ok(!content.includes('Private preference 44'))
  assert.equal((await (await api('dashboard', undefined, readCookie)).json()).views.length, 0)
  await api('views/' + id, {}, readCookie)
  assert.deepEqual((await (await api('dashboard')).json()).views[0], { ...v, id })
  await api('views/' + id, {})
  assert.equal((await (await api('dashboard')).json()).views.length, 0)
})
test('The check log records completed results once and excludes refresh requests', async () => {
  await query("update sources set checked=now(),state='ok',snapshot='[{}]' where id='gsfc'")
  await query("update sources set next_at=now() where id='gsfc'")
  await query("update sources set checked=now()+interval '1 second',state='failed' where id='gsfc'")
  const { rows } = await (await api('checks/gsfc')).json()
  assert.equal(rows.length, 2)
  assert.deepEqual(
    rows.map((r) => r.entries),
    [null, 1],
  )
  const row = (await (await api('dashboard')).json()).sources.find((s) => s.id === 'gsfc')
  assert.equal(row.checks, 2)
  assert.equal(row.successes, 1)
})
test('Calendar export keeps IST instants, marks date-only cutoffs and excludes cancelled, personal and contact fields', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  const lead = {
    ...privateItem,
    id: '54ddf017-7333-41fd-ac9c-1de83cd9072b',
    private: true,
    title: 'Title\r\nATTENDEE:invalid',
    grades: ['316L'],
    flags: [],
    reminder: '2026-01-02T08:00:00+05:30',
    deadlineDate: '2026-01-05',
  }
  const { count, content } = calendarFile([lead, { ...lead, state: 'Cancelled' }], now)
  assert.equal(count, 2)
  assert.match(content, /DTSTART:20260102T023000Z/)
  assert.match(content, /DTSTART;VALUE=DATE:20260105/)
  assert.match(content, /STATUS:TENTATIVE/)
  assert.doesNotMatch(content, /Confidential|ATTENDEE|Sanand/)
  assert.ok(content.split('\r\n').every((line) => line.length <= 75))
})

import pg from 'pg'
import { provisionRuntime } from '../scripts/runtime-role.mjs'
test('Runtime role works across upgrades and cannot administer PostgreSQL, edit audit history or delete evidence', async () => {
  const secret = random()
  await provisionRuntime(secret)
  const client = new pg.Client({ connectionString: await provisionRuntime(secret) })
  await client.connect()
  try {
    const {
      rows: [role],
    } = await client.query(
      'select current_user,rolsuper,rolcreatedb,rolcreaterole from pg_roles where rolname=current_user',
    )
    assert.equal(role.current_user, 'radar_runtime')
    assert.ok(!role.rolsuper && !role.rolcreatedb && !role.rolcreaterole)
    await client.query("insert into audit(actor,event) values('runtime','permission check')")
    await client.query('update settings set heartbeat=now()')
    await client.query("update sources set checked=now(),state='ok' where id='gacl'")
    for (const statement of [
      'delete from revisions where false',
      'delete from reports where false',
      'update audit set event=null where false',
      'delete from leads where false',
      'create table public.forbidden_test(i int)',
    ]) {
      await assert.rejects(client.query(statement), { code: '42501' })
    }
  } finally {
    await client.end()
  }
})
import { extract } from '../lib/documents.mjs'
import * as xlsx from 'xlsx-republish'
test('Spreadsheet worker reads ordinary material lists and rejects mislabeled and oversized sheets', async () => {
  const book = xlsx.utils.book_new()
  const sheet = xlsx.utils.aoa_to_sheet([['SS 304', 'One sheet']])
  xlsx.utils.book_append_sheet(book, sheet, 'BOQ')
  const workbook = () => xlsx.write(book, { bookType: 'xlsx', type: 'buffer' })
  const pages = await extract(workbook(), 'quote.xlsx')
  assert.match(pages[0].text, /SS 304/)
  await assert.rejects(extract(Buffer.from('Invalid'), 'document.xls'), /Upload/)
  sheet['!ref'] = 'A1:C1200'
  await assert.rejects(extract(workbook(), 'large.xlsx'), /Upload/)
})
