import { z } from 'zod'
import {
  sessionCookie,
  sessionKey,
  currentUser,
  checkRequest,
  limit,
  signIn,
  securityDetails,
  revoke,
  accountChange,
  RequestError,
} from '../../../lib/security.mjs'
import { stream } from '../../../lib/live.mjs'
import {
  query,
  one,
  settings,
  vault,
  unseal,
  seal,
  audit,
  addUser,
  claimAdmin,
  transaction,
} from '../../../lib/db.mjs'
import { src, split, workflows } from '../../../lib/core.mjs'
import { history, ingest, allLeads, updateLead } from '../../../lib/leads.mjs'
import { generate, leadPDF } from '../../../lib/reports.mjs'
import { extract, parseMail, importCSV } from '../../../lib/documents.mjs'
import { normalize } from '../../../lib/match.mjs'
import { refresh, configured } from '../../../lib/sources.mjs'
import { callback, beginGoogle, googleAdmin } from '../../../lib/gmail.mjs'
import { receive } from '../../../lib/hooks.mjs'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } })
const fail = (error, status = 400) => json({ error }, status)
const file = (name, content, type = 'application/pdf') =>
  new Response(new Uint8Array(content), {
    headers: {
      'Content-Disposition': 'attachment; filename="' + name.replace(/[^a-z0-9_.-]/gi, '_') + '"',
      'Content-Type': type,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
const short = z.string().trim().max(2000)
const change = z.object({
  version: z.number().int().positive().optional(),
  saved: z.boolean().optional(),
  stage: z.union([z.enum(workflows), z.literal('')]).optional(),
  note: short.optional(),
  owner: short.optional(),
  action: short.optional(),
  reminder: z.iso.datetime().nullable().optional(),
})
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const config = z.object({
  grades: short,
  products: short,
  sizes: short,
  keywords: short,
  mild: z.boolean(),
  wide: z.boolean(),
  daily: clock,
  weekly: clock,
  monthly: clock,
  recipients: short,
})
async function login(input, req) {
  const result = await signIn(input, req)
  return result.token ? json({ ok: true }, 200, sessionCookie(result.token, 43200)) : json(result, 401)
}
async function readBytes(req, max) {
  const tooLarge = () => new RequestError('Upload too large', 413)
  if (Number(req.headers.get('content-length')) > max) throw tooLarge()
  const chunks = []
  let size = 0
  for await (const chunk of req.body || []) {
    size += chunk.length
    if (size > max) throw tooLarge()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function readJSON(req, max) {
  const raw = await readBytes(req, max)
  let data
  try {
    data = JSON.parse(raw.toString() || '{}')
  } catch {
    throw new RequestError('Invalid JSON')
  }
  if (!data || Array.isArray(data) || typeof data !== 'object')
    throw new RequestError('Expected a JSON object')
  return data
}
async function handle(req, ctx) {
  const [op, id] = (await ctx.params).path
  const post = req.method === 'POST'
  if (op === 'health') {
    const row = await one('select heartbeat from settings')
    const ok = row?.heartbeat && Date.now() - row.heartbeat < 240000
    return json({ database: true, worker: !!ok }, ok ? 200 : 503)
  }
  checkRequest(req, op)
  if (op === 'hooks') return receive(req, id, await readBytes(req, 1000000))
  const token = sessionKey(req)
  if (post && ['login', 'activate'].includes(op)) {
    await limit('auth:all', 120)
    const body = await readJSON(req, 4096)
    if (op === 'activate' && post) {
      const entry = z
        .object({
          email: z.email().max(250).toLowerCase(),
          password: z.string().min(12).max(512),
          name: short.min(1).max(120),
          code: short.min(1),
        })
        .parse(body)
      if (!(await claimAdmin(entry))) return fail('Invalid or expired setup code', 403)
      return login({ email: entry.email, password: entry.password }, req)
    }
    return login(body, req)
  }
  const user = await currentUser(token)
  // A second tab can replace the shared cookie while an earlier operator has an edit open.
  // The public session ID is a consistency check. Authentication still requires the HttpOnly cookie.
  const expected = req.headers.get('x-radar-session')
  if (expected && expected !== user?.session) return fail('Your session changed. Sign in again.', 401)
  if (op === 'logout' && post) {
    const ended = await one('delete from sessions where token=$1 returning email', [token])
    if (ended) await audit(ended.email, 'Signed out')
    return json({}, 200, sessionCookie())
  }
  if (!user)
    return json(
      {
        error: 'Sign in required',
        setup:
          op === 'dashboard' &&
          !!(await one(
            'select id from settings where setup_digest is not null and setup_expires>now() and not exists(select 1 from accounts)',
          )),
      },
      401,
    )
  const admin = user.role === 'admin',
    viewer = user.role === 'viewer'
  if (!post && op === 'live') return stream(req, user, token)
  if (!post && op === 'security') return json(await securityDetails(user))
  if (post && op === 'touch') {
    await query("update sessions set last_seen=now() where id=$1 and last_seen<now()-interval '30 seconds'", [
      user.session,
    ])
    return json({ ok: true })
  }
  if (post && op === 'revoke') return json(await revoke(user, id))
  if (post && (op === 'password' || op === 'mfa')) {
    return json(await accountChange(user, op === 'password' ? op : id, await readJSON(req, 4096)))
  }
  if (post && op === 'read-alerts') {
    const events = z
      .array(z.string().regex(/^[a-z0-9_:.+-]{1,180}$/i))
      .max(500)
      .parse((await readJSON(req, 100000)).events)
    await limit('read:' + user.email, 120)
    await query('insert into alert_reads(email,event) select $1,unnest($2::text[]) on conflict do nothing', [
      user.email,
      events,
    ])
    await query("select pg_notify('radar_live','sync:'||id::text) from sessions where email=$1 and id<>$2", [
      user.email,
      user.session,
    ])
    return json({ ok: true })
  }
  if (post && op === 'search') {
    await limit('search:' + user.email, 120)
    const term = z
      .string()
      .trim()
      .min(1)
      .max(200)
      .parse((await readJSON(req, 2000)).term)
    const ids = await query(
      "select id from leads where ($1=false or record->>'private'='false') and strpos(lower(record::text),lower($2))>0",
      [viewer, term],
    )
    return json({ ids: ids.map((r) => r.id) })
  }
  if (post && op === 'views') {
    await limit('views:' + user.email, 40)
    if (id) await query('delete from saved_views where id=$1 and email=$2', [z.uuid().parse(id), user.email])
    else {
      const view = z
        .object({
          name: z.string().trim().min(1).max(60),
          tab: z.enum([
            'Overview',
            'Private Leads',
            'Public Tenders',
            'Confirmed Orders',
            'Watchlist',
            'Deadline Calendar',
          ]),
          scope: z.string().max(60),
          sort: z.enum(['', 'fit', 'soon', 'late']),
          calendar: z.boolean(),
          filters: z.partialRecord(
            z.enum(['search', 'buyer', 'grade', 'type', 'product', 'status', 'district', 'source', 'size']),
            short,
          ),
        })
        .parse(await readJSON(req, 16000))
      await transaction(async (q) => {
        await q('select 1 from accounts where email=$1 for update', [user.email])
        const [total] = await q('select count(*)::int n from saved_views where email=$1', [user.email])
        if (total.n >= 20) throw new RequestError('Remove a saved view before adding another. Maximum 20.')
        await q('insert into saved_views(email,content) values($1,$2)', [
          user.email,
          seal(JSON.stringify(view)),
        ])
      })
    }
    await query("select pg_notify('radar_live','sync:'||id::text) from sessions where email=$1 and id<>$2", [
      user.email,
      user.session,
    ])
    return json({ message: id ? 'Saved view removed' : 'View saved' })
  }
  if (post && viewer) return fail('Read only', 403)
  if (['generate', 'pdf'].includes(op)) await limit('print:' + user.email, 10)
  if (post && ['mail-import', 'import'].includes(op)) await limit('upload:' + user.email, 75)
  if (post) await limit('write:' + user.email, 180)
  const body = post ? await readJSON(req, ['mail-import', 'import'].includes(op) ? 12000000 : 64000) : {}
  const cfg = await settings()
  if (op === 'dashboard') {
    const secret = admin ? await vault() : {}
    // An index refresh must not resend entire documents, raw emails or contact fields.
    const leads = (await allLeads(cfg, Date.now(), viewer)).map(
      ({
        canonical,
        original,
        pages,
        links,
        buyerAddress,
        contact,
        proof,
        terms,
        evidence,
        sourceId,
        items,
        ...l
      }) => ({
        ...l,
        items: items.map(({ description, make, mtc, inspection, delivery, ...item }) => item),
      }),
    )
    const sources = (
      await query(
        `select id,enabled,minutes,state,last_ok,checked,next_at,failures,message,jsonb_array_length(snapshot) as notices,
           coalesce(hours.checks,0) checks,coalesce(hours.successes,0) successes
          from sources left join (select source,count(*)::int checks,count(*) filter(where state='ok')::int successes
            from source_checks where at>now()-interval '24 hours' group by source) hours on source=id order by id`,
      )
    ).map((s) => ({
      ...s,
      ready: src(s.id).mode === 'index' || configured(s.id, secret),
    }))
    const reports = viewer
      ? []
      : await query('select id,kind,period,generated,summary from reports order by generated desc limit 365')
    const users = viewer ? [] : await query('select name,email,role,disabled from accounts order by name')
    const logs = admin
      ? await query(
          'select id,recipient,attempts,state,message,updated from mail order by updated desc limit 40',
        )
      : []
    const trail = admin ? await query('select * from audit order by id desc limit 80') : []
    const worker = (await one('select heartbeat from settings')).heartbeat
    return json({
      user,
      views: (
        await query('select id,content from saved_views where email=$1 order by created desc', [user.email])
      ).map((r) => ({ id: r.id, ...JSON.parse(unseal(r.content)) })),
      seen: (
        await query('select event from alert_reads where email=$1 order by seen desc limit 5000', [
          user.email,
        ])
      ).map((v) => v.event),
      users,
      leads,
      sources,
      worker,
      reports,
      logs,
      trail,
      scope: secret.indiaScope,
      mailReady: !!((secret.smtp || secret.gmail?.outbound) && secret.testTo),
      google: admin
        ? {
            redirect: callback(),
            account: secret.gmail?.account,
            label: secret.gmail?.label,
            outbound: secret.gmail?.outbound,
            recipient: secret.testTo,
          }
        : undefined,
      cfg: admin ? cfg : { ...cfg, recipients: '' },
    })
  }
  if (!post && op === 'checks' && src(id)) {
    const rows = await query(
      'select at,state,entries,message from source_checks where source=$1 order by at desc limit 60',
      [id],
    )
    return json({ rows })
  }
  if (op === 'notices' && src(id)?.mode === 'index') {
    const row = await one('select last_ok,snapshot from sources where id=$1', [id])
    return json({ last: row?.last_ok, rows: row?.snapshot || [] })
  }
  if (op === 'history' || op === 'pdf') {
    z.uuid().parse(id)
    const [lead] = await allLeads(cfg, Date.now(), viewer, id)
    if (!lead) return fail('Record unavailable', 404)
    if (op === 'history') {
      const details = await history(id, lead.locked)
      if (viewer) {
        details.notes = []
        for (const r of details.revisions) delete r.actor
      }
      if (lead.private) await audit(user.email, 'Viewed private evidence', id)
      return json({ ...details, lead })
    }
    await audit(user.email, 'Lead PDF', id)
    return file('radar-' + id + '.pdf', await leadPDF(lead))
  }
  if (op === 'document') {
    const row = await one(
      "select r.attachment,r.filename from revisions r join leads l on l.id=r.lead where r.id=$1 and l.record->>'locked'='false' and ($2=false or r.data->>'private'='false')",
      [z.coerce.number().int().parse(id), viewer],
    )
    if (!row?.attachment) return fail('Unavailable', 404)
    await audit(user.email, 'Source download', id)
    return file(row.filename, unseal(row.attachment), 'application/octet-stream')
  }
  if (op === 'archive' && !viewer) {
    const row = await one('select * from reports where id=$1', [z.uuid().parse(id)])
    if (!row) return fail('Unknown report', 404)
    await audit(user.email, 'Report download', id)
    return file(row.kind + '-' + row.period + '.pdf', unseal(row.document))
  }
  if (!post) return fail('Invalid operation', 404)
  if (op === 'update') {
    await updateLead(z.uuid().parse(id), change.parse(body), user.email)
    return json({ ok: true })
  }
  if (op === 'mail-import') {
    const { data, name, source } = z
      .object({ data: z.string(), name: short.regex(/\.eml$/i), source: z.enum(['inbox', 'justdial']) })
      .parse(body)
    const bytes = Buffer.from(data, 'base64')
    const r = await parseMail(bytes, source)
    const result = await ingest(r, user.email, { cfg, file: bytes, filename: name })
    return json({ ...result, type: r.type })
  }
  if (op === 'import') {
    const { record, name, data, bulk, editing } = z
      .object({
        record: z.record(z.string(), z.unknown()),
        name: short.optional(),
        data: z.string().optional(),
        bulk: z.boolean().optional(),
        editing: z.object({ id: z.uuid(), version: z.number().int().positive() }).optional(),
      })
      .parse(body)
    if (data && !name) return fail('Upload needs a filename')
    const bytes = data ? Buffer.from(data, 'base64') : null
    if (bytes?.length > 8000000) return fail('Maximum size 8 MB')
    if (bulk && bytes) {
      const rows = importCSV(bytes, record.source)
      for (const r of rows) normalize(r, cfg)
      const results = []
      for (const r of rows) results.push(await ingest(r, user.email, { cfg }))
      return json({
        message:
          results.filter((r) => r.result !== 'duplicate').length +
          ' records processed · ' +
          results.filter((r) => r.result === 'duplicate').length +
          ' duplicates skipped',
      })
    }
    if (record.locked && bytes) return fail('Do not upload locked material')
    if (bytes) {
      if (/\.eml$/i.test(name)) return fail('Use Import email for Gmail or Justdial exports')
      else record.pages = await extract(bytes, name)
    }
    const result = await ingest(record, user.email, { cfg, file: bytes, filename: name, editing })
    return json({
      ...result,
      message: result.result === 'duplicate' ? 'Already imported' : 'Record ' + result.result,
    })
  }
  if (op === 'refresh') return json({ message: await refresh(id) })
  if (op === 'generate') {
    const kind = z.enum(['daily', 'weekly', 'monthly', 'test']).parse(id)
    if (kind === 'test' && (!admin || !(await vault()).testTo))
      return fail('Configure internal test delivery first')
    const report = await generate(
      kind === 'test' ? 'daily' : kind,
      Date.now(),
      kind === 'test' ? 'test' : 'manual',
    )
    await audit(user.email, 'Requested ' + kind, report)
    return json({ id: report, message: kind === 'test' ? 'Test queued for worker' : 'Report archived' })
  }
  if (!admin) return fail('Administrator required', 403)
  if (op === 'google') {
    if (id === 'start') return json(await beginGoogle(body, token))
    if (id === 'finish' || id === 'disconnect')
      return json(await googleAdmin(body, token, user.email, id === 'disconnect'))
    return fail('Unavailable', 404)
  }
  if (op === 'settings') {
    const values = config.parse(body)
    const secret = await vault()
    if (
      split(values.recipients).some(
        (v) => !z.email().safeParse(v).success || !split(secret.allowedRecipients).includes(v),
      )
    )
      return fail('Only internal addresses on the deployment allowlist may receive reports')
    await query('update settings set config=$1', [values])
    if (['grades', 'products', 'sizes', 'keywords', 'mild'].some((k) => values[k] !== cfg[k]))
      await query('update sources set etag=null,modified=null where enabled')
    if (!values.wide) await query("update sources set enabled=false where id='dairy'")
    await audit(user.email, 'Settings changed')
    return json({ message: 'Settings saved' })
  }
  if (op === 'source') {
    const { enabled, minutes } = z
      .object({ enabled: z.boolean(), minutes: z.number().int().min(5).max(10080) })
      .parse(body)
    const s = src(id)
    if (
      !s ||
      (enabled && ((s.mode !== 'index' && !configured(id, await vault())) || (id === 'dairy' && !cfg.wide)))
    )
      return fail('Source needs setup or a wider watchlist')
    await query(
      "update sources set minutes=$2,enabled=$3,next_at=case when state='failed' then next_at else now() end where id=$1",
      [id, minutes, enabled],
    )
    await audit(user.email, enabled ? 'Enabled source' : 'Disabled source', id)
    return json({ message: 'Check schedule updated' })
  }
  if (op === 'users') {
    const u = z
      .object({
        name: short.min(1),
        email: z.email(),
        role: z.enum(['admin', 'staff', 'viewer']),
        password: z.string().min(12).max(512),
      })
      .parse(body)
    await addUser(u.name, u.email, u.role, u.password)
    await audit(user.email, 'Account created', u.email)
    return json({ message: 'Account created' })
  }
  if (op === 'disable' && body.email !== user.email) {
    const email = z.email().toLowerCase().parse(body.email)
    if (email === user.email) return fail('Cannot disable your own account')
    await transaction(async (q) => {
      const rows = await q('update accounts set disabled=true where email=$1 returning email', [email])
      if (!rows.length) throw new RequestError('Unknown account')
      await q('delete from sessions where email=$1', [email])
      await audit(user.email, 'Account disabled', email, q)
    })
    return json({ message: 'Account disabled' })
  }
  return fail('Unavailable', 404)
}
async function route(req, ctx) {
  try {
    return await handle(req, ctx)
  } catch (e) {
    if (e instanceof RequestError) return fail(e.message, e.status)
    if (e.code === 'RADAR_CONFLICT')
      return fail(
        'This record changed on another device. Reopen it to review the latest version before saving.',
        409,
      )
    if (e instanceof z.ZodError) return fail(e.issues[0].path.join(' · ') + ' — ' + e.issues[0].message)
    if (e.code === '23505') return fail('This entry already exists', 409)
    if (
      /^(Gmail |Use a name|Email needs|Expected|An order|Select the|Upload|Split PDFs|Import |Unknown owner|Maximum|No such)/.test(
        e.message,
      )
    )
      return fail(e.message)
    console.error(
      'Radar API failure',
      e.name,
      e.code || '',
      e.stack?.split('\n').find((v) => v.trim().startsWith('at ')),
    )
    return fail('Unable to complete this action. Check the input, document format or service logs.', 500)
  }
}
export { route as GET, route as POST }
