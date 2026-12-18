import { chromium } from 'playwright-core'
import nodemailer from 'nodemailer'
import {
  active,
  day,
  due,
  fields,
  fmt,
  health,
  lineFields,
  nextStep,
  period,
  quantity,
  split,
  src,
  status,
  types,
  unique,
  istDay,
  dueKinds,
} from './core.mjs'
import { sendGoogle } from './gmail.mjs'
import { transaction, query, one, seal, unseal, settings, vault, audit } from './db.mjs'
import { allLeads } from './leads.mjs'
const esc = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export const mask = (s) => String(s || '').replace(/\S+@\S+|(?:\+?\d[ ().-]*){7,}/g, '[masked]')
const link = (v, t) => (/^https?:\/\//.test(v) ? '<a href="' + esc(v) + '">' + esc(t) + '</a>' : '')
const empty = (l) => (l.private ? 'Not shared' : 'Not published')
export async function pdf(title, sub, body) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--disable-dev-shm-usage'],
    env: Object.fromEntries(
      ['PATH', 'LANG', 'HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'LD_LIBRARY_PATH']
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    ),
  })
  try {
    const page = await browser.newPage({ javaScriptEnabled: false })
    await page.route('**/*', (r) => r.abort())
    await page.setContent(
      '<!doctype html><meta charset="utf-8"><style>body{color:#142135;font:12px/1.55 "Noto Sans",sans-serif}h1{font-size:24px;margin:6px 0}h2{break-after:avoid;font-size:15px;padding:6px 10px;background:#edf1f5;border-left:3px solid #ee692b}header{border-top:4px solid #ee692b;padding:14px 0 8px}strong{color:#ae441a}section{break-inside:avoid;border-bottom:1px solid #d9dfe5;padding:8px 4px}a{color:#254ba1}p{margin:3px 0}body{overflow-wrap:anywhere}</style><header><strong>AARTI ENTERPRISE &nbsp; / &nbsp; GUJARAT STEEL TENDER RADAR ' +
        '</strong><h1>' +
        esc(title) +
        '</h1>' +
        esc(sub) +
        '</header>' +
        body,
    )
    return await page.pdf({
      format: 'A4',
      margin: { top: '13mm', bottom: '18mm', left: '15mm', right: '15mm' },
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="font:9px sans-serif;width:100%;margin:0 15mm;color:#566273">Aarti Enterprise · Internal use only <span style="float:right">Page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
    })
  } finally {
    await browser.close()
  }
}
function item(l, n, detail = false) {
  const txt = (v) => esc(l.private ? mask(v) : v)
  const missing = empty(l)
  const head =
    '<section><b>' +
    txt(l.title) +
    ' · ' +
    txt(l.buyer) +
    '</b> &nbsp; ' +
    txt(l.district) +
    '<p>' +
    esc(types[l.type]) +
    ' · ' +
    esc(status(l, n)) +
    (l.stale ? ' · Stale' : '') +
    ' · ' +
    l.sources.map((v) => src(v).name).join(', ') +
    ' · ' +
    (l.reference ? txt(l.reference) : 'Record ' + esc(l.id.slice(0, 8))) +
    '</p>'
  const lines = l.items
    .map((i) =>
      detail
        ? Object.entries(lineFields)
            .map(([k, t]) => t + ' — ' + txt(i[k] || missing))
            .join(' · ')
        : [
            i.material,
            i.grade,
            i.product,
            i.dimensions,
            i.diameter,
            i.thickness,
            i.schedule,
            quantity(i) === '—' ? missing : quantity(i),
          ]
            .filter(Boolean)
            .map(txt)
            .join(' · '),
    )
    .join('<br>')
  const cut = l.deadline ? fmt(l.deadline) : l.deadlineDate ? l.deadlineDate + ' · time unpublished' : missing
  return (
    head +
    lines +
    '<p>Deadline / required by — ' +
    esc(cut) +
    ' · Next — ' +
    txt(nextStep(l, n)) +
    '</p>' +
    (l.change ? '<p>' + esc(l.change) + ' · ' + fmt(l.changed) + '</p>' : '') +
    (l.confirmed ? '<p>Confirmed ' + fmt(l.confirmed) + ' · ' + txt(l.proof) + '</p>' : '') +
    (l.reminder ? '<p>Follow-up · ' + fmt(l.reminder) + '</p>' : '') +
    (l.private
      ? 'Contact masked'
      : unique([l.url, ...l.links])
          .map((u, i) => link(u, i ? 'Document ' + i : 'Official listing'))
          .join(' · ')) +
    '</section>'
  )
}
export async function leadPDF(l) {
  const now = Date.now()
  return pdf(
    mask(l.title),
    'Generated ' + fmt(now) + ' IST',
    item(l, now, true) +
      '<h2>Evidence and terms</h2><p>' +
      esc(mask(l.delivery)) +
      ' ' +
      esc(l.pin) +
      ' · ' +
      esc(l.reasons.join(', ')) +
      '</p>' +
      Object.entries(fields)
        .map(([k, t]) => '<p><b>' + t + '</b> ' + esc(mask(l.terms[k] || empty(l))) + '</p>')
        .join('') +
      '<h2>Original record</h2>' +
      esc(mask(l.original)),
  )
}
const inRange = (date, p) => Date.parse(date) >= p.start && Date.parse(date) < p.end
function tally(rows, fn) {
  const result = new Map()
  for (const r of rows) for (const key of fn(r)) result.set(key, (result.get(key) || 0) + 1)
  return [...result].map(([k, v]) => mask(k) + ' ' + v).join(' · ') || 'No recorded matches'
}
export function compose(kind, n, cfg, leads, sources, changes = []) {
  const p = period(kind, n)
  const all = leads.filter(
    (l) =>
      l.relevant && (l.local || l.district === 'Unclear' || (cfg.wide && l.district !== 'Outside Gujarat')),
  )
  const fresh = all.filter((l) => inRange(l.created, p))
  const historical = (l) =>
    !l.private && (l.type === 'award' || ['Expired', 'Cancelled'].includes(status(l, n)))
  const recent = fresh.filter((l) => !historical(l))
  const direct = recent.filter((l) => l.type === 'tender')
  const enquiries = fresh.filter((l) => l.type === 'enquiry')
  const orders = all.filter((l) => l.type === 'order' && inRange(l.confirmed, p))
  const open = all.filter((l) => active(l, n))
  const revisions = changes.flatMap((r) => {
    const l = all.find((row) => row.id === r.lead)
    return l
      ? [
          {
            ...l,
            changed: r.at,
            change:
              r.kind +
              ' · ' +
              (r.old_date ? fmt(r.old_date) : 'Unknown') +
              ' → ' +
              (r.state === 'Cancelled' ? 'Cancelled' : r.new_date ? fmt(r.new_date) : r.state),
          },
        ]
      : []
  })
  const groups = [
    ['New direct tenders', direct],
    ['New private enquiries', enquiries],
    ['Confirmed orders', orders],
    ['Indirect project leads', recent.filter((l) => l.type === 'indirect')],
    ['Corrigenda and changes', revisions],
    [
      'Upcoming deadlines · next 7 days',
      open.filter((l) => l.deadline && Date.parse(l.deadline) <= n + day * 7),
    ],
    ['Follow-ups due', all.filter((l) => due(l, n))],
    ['Still open at generation · verified local records', open],
    ['Awards and closed notices', fresh.filter(historical)],
    ['Unverified prospects · excluded from demand', fresh.filter((l) => l.type === 'prospect')],
  ]
  const coverage = sources
    .filter((s) => s.id !== 'dairy' || cfg.wide)
    .map(
      (s) =>
        src(s.id).name +
        ' — ' +
        health(s, n) +
        ' · ' +
        (s.message || src(s.id).coverage) +
        ' · Last success ' +
        (s.last_ok ? fmt(s.last_ok) : 'unchecked'),
    )
  const gaps = sources
    .filter(
      (s) => ['Failed', 'Delayed', 'Awaiting check'].includes(health(s, n)) && (s.id !== 'dairy' || cfg.wide),
    )
    .map((s) => src(s.id).name + ' (' + health(s, n) + ')')
  const summary =
    kind.toUpperCase() +
    ' · ' +
    p.label +
    ' IST\nRecorded ' +
    direct.length +
    ' direct tenders, ' +
    enquiries.length +
    ' private enquiries, ' +
    orders.length +
    ' confirmations. ' +
    open.length +
    ' verified local records open at generation.\nPartial coverage. Manual and unconfigured sources have unknown demand. ' +
    gaps.join(', ')
  const included = recent.filter((l) => !['award', 'prospect'].includes(l.type))
  const body =
    '<p>' +
    esc(summary) +
    '</p><h2>New records by district and grade</h2>District · ' +
    esc(tally(included, (l) => [l.district])) +
    '<br>Grade · ' +
    esc(tally(included, (l) => (l.grades.length ? l.grades : ['Unknown grade']))) +
    groups
      .map(
        ([t, rows]) => '<h2>' + esc(t) + ' · ' + rows.length + '</h2>' + rows.map((l) => item(l, n)).join(''),
      )
      .join('') +
    '<h2>Source coverage and gaps</h2>' +
    coverage.map((s) => '<p>' + esc(s) + '</p>').join('') +
    '<h2>Official sources</h2>' +
    sources
      .filter((s) => src(s.id)?.url && !src(s.id).private && (s.id !== 'dairy' || cfg.wide))
      .map((s) => link(src(s.id).url, src(s.id).name))
      .join(' · ')
  return {
    body,
    summary,
    period: p.label,
    title: kind[0].toUpperCase() + kind.slice(1) + ' opportunity report',
    sub: 'Period ' + p.label + ' · Generated ' + fmt(n) + ' IST',
  }
}
export async function generate(kind, n = Date.now(), mode = 'manual') {
  const cfg = await settings(),
    p = period(kind, n)
  const job = mode === 'scheduled' ? kind + '/' + p.label : crypto.randomUUID()
  const existing = await one('select id from reports where job=$1', [job])
  if (existing) return existing.id
  const changes = await query(
    "select * from (select lead,at,kind,data->>'state' as state,data->>'deadline' as new_date,lag(data->>'deadline') over(partition by lead order by id) as old_date from revisions) c where at>=$1 and at<$2 and kind not in ('Original','Source linked')",
    [new Date(p.start), new Date(p.end)],
  )
  const report = compose(
    kind,
    n,
    cfg,
    await allLeads(cfg, n),
    await query('select * from sources order by id'),
    changes,
  )
  const file = await pdf(report.title, report.sub, report.body)
  const secret = await vault()
  const recipients =
    mode === 'manual' ? [] : mode === 'test' ? [secret.testTo].filter(Boolean) : split(cfg.recipients)
  return transaction(async (q) => {
    const [row] = await q(
      'insert into reports(job,kind,period,generated,summary,document) values($1,$2,$3,$4,$5,$6) on conflict do nothing returning id',
      [job, mode === 'test' ? 'test' : kind, p.label, new Date(n), report.summary, seal(file)],
    )
    if (!row) return (await q('select id from reports where job=$1', [job]))[0].id
    for (const to of unique(recipients.map((x) => x.toLowerCase())))
      await q('insert into mail(report,recipient) values($1,$2)', [row.id, to])
    await audit('reports', mode, row.id, q)
    return row.id
  })
}
export async function deliver() {
  const secret = await vault()
  const viaGoogle = !secret.smtp?.host && secret.gmail?.outbound
  if (!secret.smtp?.host && !viaGoogle) return
  // Claim before network I/O. Unknown post-DATA outcomes must never auto-resend.
  const row = await one(
    "update mail set state='sending',attempts=attempts+1,updated=now() where id=(select id from mail where state='queued' and next_at<=now() order by id for update skip locked limit 1) returning *",
  )
  if (!row) return
  const r = await one('select * from reports where id=$1', [row.report])
  const smtp = viaGoogle ? { from: secret.gmail.account } : secret.smtp
  const local = ['127.0.0.1', 'localhost'].includes(smtp.host)
  try {
    const tx = nodemailer.createTransport(
      viaGoogle
        ? { streamTransport: true, buffer: true, newline: 'windows' }
        : {
            host: smtp.host,
            port: smtp.port,
            secure: smtp.port === 465,
            requireTLS: !local && smtp.port !== 465,
            ignoreTLS: local,
            connectionTimeout: 12000,
            socketTimeout: 30000,
            auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
            disableFileAccess: true,
            disableUrlAccess: true,
          },
    )
    const allowed = split(secret.allowedRecipients).map((x) => x.toLowerCase())
    if (!allowed.includes(row.recipient) || !/^[^\s<>,;@]+@[^\s<>,;@]+$/.test(row.recipient))
      throw Error('Recipient outside internal allowlist')
    if (viaGoogle && row.recipient !== secret.gmail.account) throw Error('Outside Gmail allowlist')
    const sent = await tx.sendMail({
      from: smtp.from,
      to: row.recipient,
      subject: 'Aarti Enterprise · ' + r.kind + ' radar · ' + r.period,
      text: r.summary,
      messageId: '<' + r.id + '.' + row.id + '@radar.aarti.invalid>',
      attachments: [{ filename: 'radar-' + istDay(r.generated) + '.pdf', content: unseal(r.document) }],
    })
    if (viaGoogle) await sendGoogle(secret.gmail, sent.message)
  } catch (e) {
    const safe =
      (viaGoogle && e.status >= 400 && e.status < 500) ||
      ['ECONNECTION', 'EDNS', 'EAUTH', 'ECONNREFUSED'].includes(e.code) ||
      e.responseCode >= 400
    const state =
      safe && row.attempts < 4 ? 'queued' : safe || e.message.includes('allowlist') ? 'failed' : 'uncertain'
    await query(
      "update mail set state=$2,message=$3,next_at=now()+interval '5 minutes'*attempts,updated=now() where id=$1",
      [row.id, state, e.code || 'Check mail configuration and recipient allowlist'],
    )
    return
  }
  await query("update mail set state='sent',message=$2,updated=now() where id=$1", [
    row.id,
    viaGoogle ? 'Accepted by Gmail' : 'Accepted by SMTP',
  ])
}
export async function schedule(now = Date.now()) {
  for (const k of dueKinds(await settings(), now)) await generate(k, now, 'scheduled')
  await deliver()
}
