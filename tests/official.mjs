// Explicit opt-in network smoke test. Test-only Postgres and a loopback SMTP sink.
import assert from 'node:assert/strict'
import { SMTPServer } from 'smtp-server'
import { cluster } from '../scripts/local.mjs'
import { initialize, pool, query, one } from '../lib/db.mjs'
import { checkSource } from '../lib/sources.mjs'
import { POST, GET } from '../app/api/[...path]/route.js'
import { schedule } from '../lib/reports.mjs'
import { istDay, instant, day } from '../lib/core.mjs'
const db = await cluster('official-' + process.pid, 55442)
let accepted = 0
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ['STARTTLS'],
  onData(stream, session, cb) {
    stream.resume()
    stream.on('end', () => {
      accepted++
      cb()
    })
  },
})
try {
  await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve))
  process.env.INTEGRATION_SECRETS = JSON.stringify({
    smtp: { host: '127.0.0.1', port: smtp.server.address().port, from: 'sender@aarti.invalid' },
    allowedRecipients: 'sink@aarti.invalid',
  })
  await initialize()
  await query('update settings set config=config||\'{"recipients":"sink@aarti.invalid"}\'::jsonb')
  if (process.env.PUBLIC_DAIRY_PDFS === '1') {
    await query("update sources set enabled=true where id='dairy'")
    console.log('Dairy check', await checkSource('dairy'))
  }
  const message = await checkSource('iitoff')
  console.log(message)
  assert.equal((await one("select state from sources where id='iitoff'")).state, 'ok')
  let cookie = ''
  const api = async (path, body) => {
    const response = await (body ? POST : GET)(
      new Request('http://localhost/api/' + path, {
        headers: { cookie, 'x-radar': '1' },
        method: body ? 'POST' : 'GET',
        body: body && JSON.stringify(body),
      }),
      { params: { path: path.split('/') } },
    )
    assert.equal(response.status, 200)
    return response
  }
  cookie = (
    await api('login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })
  ).headers
    .get('set-cookie')
    .split(';')[0]
  const input = {
    record: {
      source: 'call',
      sourceId: 'phone-1',
      title: 'SS 304 Sheet',
      delivery: 'Sanand',
      original: 'Quote for 1 sheet',
      channel: 'Direct',
      type: 'enquiry',
      buyer: 'Test buyer',
    },
  }
  await api('import', input)
  assert.equal((await (await api('import', input)).json()).result, 'duplicate')
  const data = await (await api('dashboard')).json()
  console.log(
    'Official steel matches, including non-demand',
    data.leads.filter((l) => !l.private).map((l) => [l.reference, l.type, l.state]),
  )
  assert.equal(data.leads.filter((l) => l.private).length, 1)
  const now = Date.parse(instant(istDay(Date.now() + day) + 'T08:00'))
  await schedule(now)
  await schedule(now + 1000)
  const r = await one('select id from reports')
  const pdf = await api('archive/' + r.id)
  assert.equal(
    Buffer.from(await pdf.arrayBuffer())
      .subarray(0, 5)
      .toString(),
    '%PDF-',
  )
  assert.equal(accepted, 1)
  console.log('Office import, duplicate, dashboard, PDF and scheduled email passed (loopback only).')
} finally {
  smtp.close()
  await pool().end()
  await db.stop()
}
