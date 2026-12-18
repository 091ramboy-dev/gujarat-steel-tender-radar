import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { SMTPServer } from 'smtp-server'
import { simpleParser } from 'mailparser'
import { cluster } from '../scripts/local.mjs'
import { initialize, pool, query, one, unseal, settings, vault, addUser } from '../lib/db.mjs'
import { active, defaults, day, dueKinds, instant, period, quantity, status } from '../lib/core.mjs'
import { normalize } from '../lib/match.mjs'
import { extract, parseMail, importCSV } from '../lib/documents.mjs'
import { parseIndex, checkSource, sellerLead } from '../lib/sources.mjs'
import { ingest, allLeads, history } from '../lib/leads.mjs'
import { deliver, schedule } from '../lib/reports.mjs'
import { GET, POST } from '../app/api/[...path]/route.js'
let db,
  server,
  messages = []
const now = Date.parse('2026-08-12T08:00:00+05:30'),
  at = new Date(now - day)
const tender = {
  buyer: 'Dudhsagar Dairy',
  title: 'SS 304 Sheets',
  delivery: 'Naroda GIDC, Ahmedabad',
  source: 'dairy',
  reference: '323654',
  type: 'tender',
  verified: true,
  state: 'Open',
  deadline: '2026-08-22T12:30',
  url: 'https://dudhsagardairy.coop/tenders/',
}
const enquiry = {
  buyer: 'Workshop',
  source: 'call',
  delivery: 'Makarpura GIDC',
  title: 'SS 304 sheet',
  type: 'enquiry',
  channel: 'Direct',
  original: 'Please quote for 1 sheet',
}
const rows = () => allLeads(defaults, now)
before(async () => {
  db = await cluster('tests-' + process.pid, 55441)
  server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onData(stream, session, cb) {
      simpleParser(stream)
        .then((m) => {
          messages.push(m)
          cb()
        })
        .catch(cb)
    },
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const smtp = { host: '127.0.0.1', port: server.server.address().port, from: 'test@aarti.invalid' }
  process.env.INTEGRATION_SECRETS = JSON.stringify({
    smtp,
    testTo: 'internal@aarti.invalid',
    allowedRecipients: 'internal@aarti.invalid',
    hooks: { website: 'testhook' },
  })
  await initialize()
  await query('update settings set config=$1', [{ ...defaults, recipients: 'internal@aarti.invalid' }])
})
after(async () => {
  if (server) server.close()
  if (db) {
    await pool().end()
    await db.stop()
  }
})
test('1. Official table and mirror share one opportunity with both source links', async () => {
  const [entry] = parseIndex(
    'dairy',
    '<table><tr><td data-label="Tender ID">323654</td><td>SS 304 Sheets</td><td>No</td><td>22-08-2026 12:30</td><td><a href="/notice.pdf">Download</a></td></tr></table>',
  )
  assert.equal(entry.deadline, tender.deadline)
  await ingest({ ...entry, delivery: tender.delivery }, 'worker', { at })
  await ingest({ ...tender, source: 'nprocure', sourceId: '674553' }, 'admin', { at })
  const all = await rows()
  assert.equal(all.length, 1)
  assert.deepEqual(all[0].sources.sort(), ['dairy', 'nprocure'])
  assert.equal(all[0].flags.length, 0)
  assert.equal(active(all[0], now), true)
})
test('2. Verified extension and cancellation preserve original, changed and latest evidence', async () => {
  const extended = { ...tender, revision: 'Extension', deadline: '2026-08-27T12:30' }
  const { id } = await ingest(extended, 'staff', { at })
  assert.equal((await rows())[0].change, 'Deadline changed')
  await ingest({ ...extended, revision: 'Cancellation' }, 'staff', { at })
  const versions = (await history(id)).revisions
  assert.equal(versions.length, 4)
  assert.equal(versions.at(-1).data.deadline, instant(tender.deadline))
  assert.equal(versions[1].data.deadline, instant(extended.deadline))
  assert.equal(versions[0].data.state, 'Cancelled')
  assert.equal(active((await rows())[0], now), false)
})
test('3. Raster-only BOQ is OCRed and uncertain values are retained for review', async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
  try {
    const page = await b.newPage()
    await page.setContent('<canvas width="1000" height="280" style="width:660px"></canvas>')
    await page.evaluate(() => {
      const c = document.querySelector('canvas').getContext('2d')
      c.font = 'bold 45px sans-serif'
      c.fillText('BOQ   SS 316 PIPE   2 PCS', 55, 140)
    })
    const scan = await page.pdf({ format: 'A4', printBackground: true })
    const pages = await extract(scan, 'scan.pdf')
    assert.equal(pages[0].ocr, true)
    assert.match(pages[0].text, /316/)
    const r = normalize({ ...tender, pages })
    assert.match(r.flags.join(), /OCR/)
    assert.match(r.items[0].evidence, /page 1/)
  } finally {
    await b.close()
  }
})
test('4. 316L vs 316 stays unresolved, welded and seamless, NB and OD are distinct', () => {
  const r = normalize({
    ...tender,
    title: 'SS 316L pipe',
    pages: [
      { label: 'BOQ p.2', text: 'SS 316 welded 25 NB pipe\nSS 316L seamless 35 mm OD tube', ocr: false },
    ],
  })
  assert.deepEqual(r.grades, ['316L', '316'])
  assert.match(r.flags.join(), /Grade conflict/)
  assert.equal(active(r, now), false)
  assert.equal(r.items[0].diameter, '25 NB')
  assert.equal(r.items[1].diameter, '35 mm OD')
  assert.equal(r.items[0].construction, 'welded')
  assert.equal(r.items[1].construction, 'seamless')
})
test('5. Delivery controls geography even for Ahmedabad HQ', () => {
  const r = normalize({ ...tender, buyerAddress: 'Ahmedabad', delivery: 'Surat, Gujarat' })
  assert.equal(r.district, 'Surat')
  assert.equal(r.local, false)
  assert.equal(active(r, now), false)
  assert.match(normalize({ ...tender, delivery: '' }).flags.join(), /location/)
})
test('6. One sheet and unknown quantities are visible. Recent incoming requests are not assumed open', async () => {
  await ingest(enquiry, 'admin', { at })
  await ingest({ ...enquiry, original: 'Please quote for SS 304 sheets' }, 'admin', { at })
  const requests = (await rows()).filter((x) => x.type === 'enquiry')
  assert.equal(requests.length, 2)
  assert.ok(requests.every((r) => r.relevant && r.local && !active(r, now)))
  assert.deepEqual(requests.map((r) => quantity(r.items[0])).sort(), ['1 sheet', '—'])
  for (const title of ['એસએસ ૩૦૪ શીટ', 'स्टेनलेस ३०४ शीट', 'SS304 sheets'])
    assert.equal(normalize({ ...enquiry, title, original: '' }).exact, true)
  assert.equal(normalize({ ...enquiry, title: 'Mild steel pipe', original: 'Please quote' }).relevant, false)
})
test('7. Listings never count as demand. Locked contacts are discarded before persistence', async () => {
  const listing = normalize({ ...enquiry, source: 'justdial', channel: 'Listing', state: 'Open' })
  assert.equal(listing.type, 'prospect')
  assert.equal(active(listing, now), false)
  const payload = sellerLead(
    {
      UNIQUE_QUERY_ID: 12,
      QUERY_TYPE: 'B',
      QUERY_MESSAGE: 'call 9988776655',
      SENDER_EMAIL: 'secret@example.test',
      SENDER_MOBILE: '*****',
      SUBJECT: '9988776655',
    },
    { B: 'BuyLead' },
  )
  const { id } = await ingest(payload, 'seller', { at })
  const record = await history(id)
  assert.doesNotMatch(JSON.stringify(record), /9988776655|secret@/)
  assert.equal(status(record.revisions[0].data, now), 'Locked')
  assert.equal(sellerLead({ UNIQUE_QUERY_ID: 12, QUERY_TYPE: 'W' }, {}), null)
})
test('8. Inbox duplicates, stale retained data, IST report with searchable PDF, SMTP masking and idempotence', async () => {
  const m = await parseMail(
    Buffer.from(
      'Message-ID: <unique@example.test>\r\nFrom: Buyer <buyer@example.test>\r\nDate: Tue, 11 Aug 2026 13:10:00 +0530\r\nSubject: SS 304 sheets\r\n\r\nPlease quote for 1 sheet. Call 9999912345',
    ),
  )
  const input = { ...enquiry, ...m, source: 'inbox' }
  const results = await Promise.all([ingest(input, 'staff', { at }), ingest(input, 'staff', { at })])
  assert.equal(results[0].id, results[1].id)
  assert.equal((await rows()).filter((r) => r.source === 'inbox').length, 1)
  await query(
    "update sources set enabled=true,last_ok=now()-interval '1 hour',next_at=now()-interval '30 seconds' where id='dairy'",
  )
  await checkSource('dairy', async () => {
    throw Error('simulated outage')
  })
  assert.equal((await rows()).find((l) => l.reference === tender.reference).stale, true)
  await query('update settings set config=config||\'{"wide":true}\'::jsonb')
  await schedule(now)
  await schedule(now + 30000)
  await deliver()
  assert.equal(messages.length, 1)
  const msg = messages[0]
  assert.match(msg.text, /Dudhsagar Dairy \(Failed\)/)
  assert.equal(msg.attachments.length, 1)
  assert.equal((await one('select state from mail')).state, 'sent')
  const pdf = msg.attachments[0].content
  writeFileSync('.runtime/acceptance.pdf', pdf)
  const text = execFileSync('pdftotext', ['-', '-'], { input: pdf }).toString()
  assert.match(text, /Dudhsagar Dairy.*Failed/)
  assert.match(text, /2026-08-11/)
  assert.match(text, /1 sheet/)
  assert.match(text, /Page 1/)
  assert.doesNotMatch(text, /9999912345|buyer@example.test/)
  assert.ok(pdf.includes('https://dudhsagardairy.coop/tenders/'))
  assert.deepEqual(pdf, unseal((await one('select document from reports')).document))
})
test('IST calendar boundaries and editable times', () => {
  assert.deepEqual(dueKinds(defaults, Date.parse('2026-06-01T03:30:00Z')), ['daily', 'weekly', 'monthly'])
  assert.equal(period('monthly', Date.parse('2024-03-01T00:30:00+05:30')).label, '2024-02-01 – 2024-02-29')
  assert.equal(period('weekly', now).label, '2026-08-03 – 2026-08-09')
})
test('Distinct orders need separate evidence and confirmation dates', async () => {
  assert.throws(() => normalize({ ...enquiry, type: 'order' }))
  for (const reference of ['PO1', 'PO2'])
    await ingest(
      {
        ...enquiry,
        sourceId: 'buyer1',
        type: 'order',
        proof: 'Written acceptance ' + reference,
        confirmed: '2026-08-11',
        reference,
      },
      'admin',
      { at },
    )
  assert.equal((await rows()).filter((l) => l.type === 'order').length, 2)
})
test('Signature verification, permissions and encrypted credentials', async () => {
  const api = (path, data, cookie = '', headers = {}) =>
    (data ? POST : GET)(
      new Request('http://localhost/api/' + path, {
        method: data ? 'POST' : 'GET',
        body: data && JSON.stringify(data),
        headers: { cookie, 'x-radar': '1', ...headers },
      }),
      { params: { path: path.split('/') } },
    )
  await query("update sources set enabled=true where id='website'")
  const hook = { ...enquiry, sourceId: 'web1', request: true }
  const ts = Math.floor(Date.now() / 1000) + ''
  const sig = createHmac('sha256', 'testhook')
    .update(ts + '.' + JSON.stringify(hook))
    .digest('hex')
  assert.equal((await api('hooks/website', hook)).status, 403)
  assert.equal(
    (await api('hooks/website', hook, '', { 'x-radar-timestamp': ts, 'x-radar-signature': 'sha256=' + sig }))
      .status,
    200,
  )
  assert.equal((await api('dashboard')).status, 401)
  const viewer = { email: 'read@example.test', password: 'This is a test password' }
  await addUser('Read only', viewer.email, 'viewer', viewer.password)
  const auth = await api('login', viewer)
  const cookie = auth.headers.get('set-cookie').split(';')[0]
  const view = await (await api('dashboard', undefined, cookie)).json()
  assert.ok(view.leads.length && !view.leads.some((r) => r.private))
  assert.equal((await api('import', hook, cookie)).status, 403)
  assert.equal((await one('select secrets from settings')).secrets.includes('testhook'), false)
  assert.equal((await vault()).hooks.website, 'testhook')
})
test('Conflicting mirrors retain both sets of terms and exclude disputed demand', async () => {
  const base = {
    ...tender,
    reference: 'RFQ-2531',
    source: 'gem',
    terms: { payment: '30 days' },
    items: [{ quantity: '1', unit: 'sheet' }],
  }
  const { id } = await ingest(base, 'staff')
  await ingest(
    { ...base, source: 'cppp', terms: { payment: '90 days' }, items: [{ quantity: '2', unit: 'sheets' }] },
    'staff',
  )
  const lead = (await rows()).find((l) => l.id === id)
  assert.match(lead.flags.join(), /payment/)
  assert.match(lead.flags.join(), /quantity/)
  assert.equal(active(lead, now), false)
  const { revisions } = await history(id)
  assert.deepEqual(
    revisions.map((r) => r.data.terms.payment),
    ['90 days', '30 days'],
  )
})
test('CSV with quoted item JSON and index-only code SS do not invent demand', () => {
  const csv =
    'source,sourceId,title,buyer,channel,original,items\ncall,123,SS 304 Pipe,Test,Direct,Please quote,"[{""quantity"":""1"",""unit"":""pipe""}]"'
  assert.equal(quantity(normalize(importCSV(csv, 'call')[0]).items[0]), '1 pipe')
  const r = normalize({ ...tender, title: 'Security services', original: 'IITGN/MM/TENDER-SS/2019-20/526' })
  assert.equal(r.relevant, false)
})

import { beginGoogle, googleAdmin, checkGoogle, sendGoogle } from '../lib/gmail.mjs'
test('Gmail OAuth is bound to admin session, reads only the configured user label and skips repeated IDs', async () => {
  process.env.RADAR_ORIGIN = 'https://example.invalid'
  const label = 'Aarti Leads'
  const session = 'hashed-session'
  const config = {
    client: 'qa.apps.googleusercontent.com',
    secret: 'qa-only-no-credential',
    label,
    outbound: false,
  }
  const begin = new URL((await beginGoogle(config, session)).url)
  assert.equal(begin.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.readonly')
  assert.equal(begin.searchParams.get('redirect_uri'), 'https://example.invalid/')
  assert.equal(begin.searchParams.get('code_challenge_method'), 'S256')
  const payload = { state: begin.searchParams.get('state'), code: 'mock-consent' }
  const email = Buffer.from(
    'From: Justdial <leads@justdial.com>\r\nSubject: Enquiry alert\r\nMessage-ID: <export321@example.invalid>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Company Name: Test Engineering</p><p>Requirement: Please quote for one SS 316L sheet</p><p>Delivery location: Sanand GIDC 382110</p><p>Phone: 0000000000</p><script>ignore this</script>',
  )
  let reads = 0
  const stub = async (path, init) => {
    const url = new URL(path)
    if (url.hostname === 'oauth2.googleapis.com') {
      if (init.body.get('grant_type') === 'authorization_code')
        assert.equal(hashCheck(init.body.get('code_verifier')), begin.searchParams.get('code_challenge'))
      return Response.json({
        scope: begin.searchParams.get('scope'),
        refresh_token: 'fake-refresh-token',
        access_token: 'test-only',
      })
    }
    assert.equal(url.hostname, 'gmail.googleapis.com')
    assert.equal(init.headers.Authorization, 'Bearer test-only')
    if (url.pathname.endsWith('/profile')) return Response.json({ emailAddress: 'inbox@example.invalid' })
    if (url.pathname.endsWith('/labels'))
      return Response.json({ labels: [{ type: 'user', id: 'Label_7', name: label }] })
    if (url.pathname.endsWith('/messages')) {
      assert.equal(url.searchParams.get('labelIds'), 'Label_7')
      return Response.json({ messages: [{ id: 'msg' }, { id: 'outbound' }, { id: 'moved' }] })
    }
    if (url.searchParams.get('format') === 'minimal')
      return Response.json({
        sizeEstimate: email.length,
        labelIds: url.pathname.endsWith('/moved')
          ? ['INBOX']
          : url.pathname.endsWith('/outbound')
            ? ['SENT', 'Label_7']
            : ['Label_7'],
      })
    assert.ok(url.pathname.endsWith('/messages/msg'))
    reads++
    return Response.json({ raw: email.toString('base64url'), labelIds: ['Label_7'] })
  }
  await assert.rejects(googleAdmin(payload, 'different', 'staff', false, stub), /session/)
  await googleAdmin(payload, session, 'admin', false, stub)
  await assert.rejects(googleAdmin(payload, session, 'admin', false, stub), /expired/)
  const keys = (await vault()).gmail
  assert.ok(!(await one('select secrets from settings')).secrets.includes('fake-refresh-token'))
  await checkGoogle({}, keys, defaults, stub)
  await checkGoogle({}, keys, defaults, stub)
  const record = (await rows()).find((l) => l.sourceId === '<export321@example.invalid>')
  assert.equal(reads, 1)
  assert.equal(record.source, 'justdial')
  assert.equal(record.type, 'enquiry')
  assert.equal(record.buyer, 'Test Engineering')
  assert.equal(record.state, 'Unverified')
  assert.equal(record.district, 'Ahmedabad')
  assert.equal(record.pin, '382110')
  assert.equal(quantity(record.items[0]), '1 sheet')
  assert.ok(!record.original.includes('ignore this'))
  assert.equal(
    (await ingest(await parseMail(email), 'staff', { filename: 'upload.eml', file: email })).result,
    'duplicate',
  )
  await assert.rejects(sendGoogle(keys, email, stub), /disabled/)
  await googleAdmin({}, session, 'admin', true, stub)
  assert.equal((await vault()).gmail, undefined)
  assert.ok((await vault()).smtp)
})
import { createHash } from 'node:crypto'
const hashCheck = (v) => createHash('sha256').update(v).digest('base64url')
test('Listings and platform lock notices from the inbox cannot create direct demand', async () => {
  const listing = await parseMail(
    Buffer.from(
      'From: Local <leads@justdial.com>\r\nSubject: Business listing\r\n\r\nRequirement: list SS 304 tubes',
    ),
  )
  assert.equal(listing.type, 'prospect')
  assert.equal(listing.contact, undefined)
  await assert.rejects(
    parseMail(
      Buffer.from('From: Mail <masked@example.invalid>\r\nSubject: Locked lead\r\n\r\nUnlock this contact'),
    ),
    /marketplace/,
  )
})
test('Manufacturer and municipal notice indexes retain evidence and never infer delivery from issuer', () => {
  const cases = {
    vmc: '<a href="TenderNew\\2026\\Notice.pdf">Supply SS 304 sheet - 2627_590</a>',
    gsfc: '<li><div><a href="/tender/steel">Supply SS sheets</a></div><p>12/12/2026</p></li>',
    gacl: '<table><tr><td>1</td><td>Supply of SS tubes</td><td>12.12.2026</td><td>01.01.2027</td><td><a href="/rfq.pdf">Document</a></td></tr></table>',
  }
  for (const [id, html] of Object.entries(cases)) {
    const [r] = parseIndex(id, html)
    const n = normalize(r)
    assert.equal(n.relevant, true)
    assert.equal(n.local, false)
    assert.ok(n.links[0].startsWith('https://'))
    assert.ok(n.evidence.title)
    if (id === 'gacl') assert.equal(n.deadlineDate, '2027-01-01')
  }
})
test('An access denial pauses checks and retains the last successful public snapshot', async () => {
  await query("update sources set enabled=true,next_at=now() where id='vmc'")
  await checkSource('vmc', async () => ({
    rows: parseIndex('vmc', '<a href="TenderNew/2026/Road.pdf">Asphalt surfacing</a>'),
  }))
  await query("update sources set next_at=now() where id='vmc'")
  await checkSource('vmc', async () => {
    throw Error('Upstream HTTP 403')
  })
  const source = await one("select * from sources where id='vmc'")
  assert.equal(source.enabled, false)
  assert.equal(source.state, 'failed')
  assert.ok(source.last_ok)
  assert.equal(source.snapshot[0].title, 'Asphalt surfacing')
})
