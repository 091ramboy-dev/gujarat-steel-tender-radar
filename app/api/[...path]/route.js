import { z } from 'zod'
import {
  query,
  one,
  settings,
  verify,
  hash,
  vault,
  unseal,
  random,
  audit,
  addUser,
  claimAdmin,
  password as encode,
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
const cookie = (token, age) => ({
  'Set-Cookie':
    'radar=' +
    token +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    age +
    (process.env.COOKIE_INSECURE === '1' ? '' : '; Secure'),
})
async function login(input) {
  const { email, password } = z
    .object({ email: z.email().max(250).toLowerCase(), password: z.string().max(512) })
    .parse(input)
  const row = await one(
    "insert into attempts values($1,1,now()+interval '15 minutes') on conflict(id) do update set tries=case when attempts.until_at<now() then 1 else attempts.tries+1 end,until_at=case when attempts.until_at<now() then now()+interval '15 minutes' else attempts.until_at end returning tries",
    [hash(email)],
  )
  if (row.tries > 8) return fail('Try again in 15 minutes', 429)
  const user = await one('select * from accounts where email=$1 and not disabled', [email])
  if (!(await verify(password, user?.pass))) {
    await audit(email, 'Login rejected')
    return fail('Invalid credentials', 401)
  }
  const token = random()
  await query("insert into sessions values($1,$2,now()+interval '12 hours')", [hash(token), email])
  await query('delete from attempts where id=$1', [hash(email)])
  await audit(email, 'Login')
  return json({ ok: true }, 200, cookie(token, 43200))
}
async function readBytes(req) {
  if (Number(req.headers.get('content-length')) > 12000000) throw Error('Upload too large')
  const chunks = []
  let size = 0
  for await (const chunk of req.body || []) {
    size += chunk.length
    if (size > 12000000) throw Error('Upload too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function handle(req, ctx) {
  const [op, id] = (await ctx.params).path
  const post = req.method === 'POST'
  if (op === 'health') {
    const row = await one('select heartbeat from settings')
    const ok = row?.heartbeat && Date.now() - row.heartbeat < 240000
    return json({ database: true, worker: !!ok }, ok ? 200 : 503)
  }
  const cfg = await settings()
  if (op === 'hooks') return receive(req, id, await readBytes(req))
  if (post && req.headers.get('x-radar') !== '1') return fail('Invalid origin', 403)
  const token = hash(req.headers.get('cookie')?.match(/(?:^|; )radar=([a-f0-9]{64})/)?.[1] || '')
  const body = post ? JSON.parse((await readBytes(req)).toString() || '{}') : {}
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
    return login(entry)
  }
  if (op === 'login' && post) return login(body)
  if (op === 'logout' && post) {
    await query('delete from sessions where token=$1', [token])
    return json({}, 200, cookie('', 0))
  }
  const user = await one(
    'select a.email,name,role from accounts a join sessions s on a.email=s.email where token=$1 and expires>now() and not disabled',
    [token],
  )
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
  if (op === 'password' && post) {
    const creds = z.object({ current: z.string().max(512), next: z.string().min(12).max(512) }).parse(body)
    const row = await one('select pass from accounts where email=$1', [user.email])
    if (!(await verify(creds.current, row.pass))) return fail('Incorrect current password', 403)
    const pass = await encode(creds.next)
    await transaction(async (q) => {
      await q('update accounts set pass=$2 where email=$1', [user.email, pass])
      await q('delete from sessions where email=$1 and token<>$2', [user.email, token])
      await audit(user.email, 'Password changed', '', q)
    })
    return json({ message: 'Password updated' })
  }
  if (post && viewer) return fail('Read only', 403)
  if (op === 'dashboard') {
    const secret = admin ? await vault() : {}
    const leads = (await allLeads(cfg, Date.now(), viewer)).map(({ pages, original, ...l }) => ({
      ...l,
      search: [original, ...pages.map((p) => p.text)].join(' '),
    }))
    const sources = (
      await query(
        'select id,enabled,minutes,state,last_ok,checked,next_at,failures,message,jsonb_array_length(snapshot) as notices from sources order by id',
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
  if (op === 'notices' && src(id)?.mode === 'index') {
    const row = await one('select last_ok,snapshot from sources where id=$1', [id])
    return json({ last: row?.last_ok, rows: row?.snapshot || [] })
  }
  if (op === 'history' || op === 'pdf') {
    z.uuid().parse(id)
    const lead = (await allLeads(cfg, Date.now(), viewer)).find((l) => l.id === id)
    if (!lead) return fail('Record unavailable', 404)
    if (op === 'history') return json(await history(id))
    await audit(user.email, 'Lead PDF', id)
    return file('radar-' + id + '.pdf', await leadPDF(lead))
  }
  if (op === 'document') {
    const row = await one(
      "select attachment,filename from revisions where id=$1 and ($2=false or data->>'private'='false')",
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
    const { record, name, data, bulk } = body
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
    const result = await ingest(record, user.email, { cfg, file: bytes, filename: name })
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
    await query('update accounts set disabled=true where email=$1', [body.email])
    await query('delete from sessions where email=$1', [body.email])
    await audit(user.email, 'Account disabled', body.email)
    return json({ message: 'Account disabled' })
  }
  return fail('Unavailable', 404)
}
async function route(req, ctx) {
  try {
    return await handle(req, ctx)
  } catch (e) {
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
