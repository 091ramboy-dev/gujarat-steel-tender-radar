import { z } from 'zod'
import { one, query, seal, unseal, hash, random, transaction, audit } from './db.mjs'
import { parseMail } from './documents.mjs'
import { ingest } from './leads.mjs'
const base = 'https://gmail.googleapis.com/gmail/v1/users/me'
const tokenURL = 'https://oauth2.googleapis.com/token'
const readonly = 'https://www.googleapis.com/auth/gmail.readonly'
const send = 'https://www.googleapis.com/auth/gmail.send'
export const callback = () =>
  process.env.RADAR_ORIGIN?.startsWith('https://') ? new URL('/', process.env.RADAR_ORIGIN).href : ''
async function call(url, init = {}, fetcher = fetch) {
  const response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20000) })
  if (!response.ok) {
    const error = Error(
      'Gmail returned HTTP ' + response.status + '. Check authorization and label settings.',
    )
    error.status = response.status
    error.delay = Number(response.headers.get('retry-after')) * 1000 || 0
    throw error
  }
  return response.json()
}
const grant = (keys, extra, fetcher) =>
  call(
    tokenURL,
    {
      method: 'POST',
      body: new URLSearchParams({ client_id: keys.client, client_secret: keys.secret, ...extra }),
    },
    fetcher,
  )
const access = async (keys, fetcher) => {
  const result = await grant(keys, { grant_type: 'refresh_token', refresh_token: keys.refresh }, fetcher)
  if (!result.access_token) throw Error('Gmail requires renewed authorization')
  return result.access_token
}
const headers = (token) => ({ Authorization: 'Bearer ' + token })
export async function beginGoogle(body, token) {
  const keys = z
    .object({
      client: z
        .string()
        .trim()
        .regex(/^[a-z0-9_-]+\.apps\.googleusercontent\.com$/i)
        .max(250),
      secret: z.string().trim().min(8).max(500),
      label: z.string().trim().min(1).max(150),
      outbound: z.boolean(),
    })
    .parse(body)
  if (!callback()) throw Error('Gmail requires RADAR_ORIGIN to be the public HTTPS origin')
  const state = random(),
    verifier = random()
  await query("update settings set oauth_pending=$1,oauth_expires=now()+interval '10 minutes' where id=1", [
    seal(JSON.stringify({ ...keys, token, state, verifier })),
  ])
  const params = new URLSearchParams({
    client_id: keys.client,
    redirect_uri: callback(),
    scope: keys.outbound ? readonly + ' ' + send : readonly,
    prompt: 'consent',
    access_type: 'offline',
    response_type: 'code',
    state,
    code_challenge: Buffer.from(hash(verifier), 'hex').toString('base64url'),
    code_challenge_method: 'S256',
  })
  return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params }
}
function changeSender(v, account) {
  if (v.gmail?.outbound && !v.smtp) {
    delete v.testTo
    delete v.allowedRecipients
  }
  if (account && !v.smtp) {
    v.testTo = account
    v.allowedRecipients = account
  }
}
export async function googleAdmin(body, token, user, disconnect = false, fetcher = fetch) {
  let keys, pending
  if (!disconnect) {
    pending = (await one('select oauth_pending from settings where id=1 and oauth_expires>now()'))
      ?.oauth_pending
    if (!pending) throw Error('Gmail authorization expired. Start again.')
    const p = JSON.parse(unseal(pending))
    if (!body.code || p.token !== token || p.state !== body.state)
      throw Error('Gmail authorization did not match this session')
    const auth = await grant(
      p,
      {
        code: body.code,
        code_verifier: p.verifier,
        redirect_uri: callback(),
        grant_type: 'authorization_code',
      },
      fetcher,
    )
    if (
      !auth.refresh_token ||
      !auth.scope?.split(' ').includes(readonly) ||
      (p.outbound && !auth.scope.split(' ').includes(send))
    )
      throw Error('Gmail permissions incomplete. Reconnect with the selected permissions.')
    const get = (path) => call(base + path, { headers: headers(auth.access_token) }, fetcher)
    const account = z
      .email()
      .parse((await get('/profile')).emailAddress)
      .toLowerCase()
    const label = (await get('/labels')).labels.find((l) => l.type === 'user' && l.name === p.label)
    if (!label) throw Error('Gmail label missing. Create the named custom label and try again.')
    keys = {
      client: p.client,
      secret: p.secret,
      label: p.label,
      id: label.id,
      account,
      refresh: auth.refresh_token,
      outbound: p.outbound,
    }
  }
  await transaction(async (q) => {
    await q("select pg_advisory_xact_lock(hashtext('feed:gmail'))")
    const [row] = await q('select secrets,oauth_pending from settings where id=1 for update')
    if (!disconnect && !pending.equals(row.oauth_pending || Buffer.alloc(0)))
      throw Error('Gmail authorization expired')
    const v = row.secrets ? JSON.parse(unseal(row.secrets)) : {}
    changeSender(v, keys?.outbound && keys.account)
    if (keys) v.gmail = keys
    else delete v.gmail
    await q('update settings set secrets=$1,oauth_pending=null,oauth_expires=null where id=1', [
      seal(JSON.stringify(v)),
    ])
    await q(
      "update sources set enabled=$1,next_at=now(),last_ok=null,checked=null,state='idle',message='',failures=0,cursor_data=null where id='gmail'",
      [!!keys],
    )
    await audit(user, keys ? 'Gmail label authorized' : 'Gmail disconnected', 'gmail', q)
  })
  return {
    message: keys
      ? 'Gmail connected. First label check queued.'
      : 'Gmail disconnected. Revoke Google access in your Google Account.',
  }
}
// Follow label-restricted pages. A completed scan is repeated to catch older mail that was newly labelled.
// IDs already stored are skipped before requesting any message content.
export async function checkGoogle(source, keys, cfg, fetcher = fetch) {
  if (!keys?.id || !keys?.refresh) throw Error('Gmail authorization required')
  const token = await access(keys, fetcher)
  const get = (path) => call(base + path, { headers: headers(token) }, fetcher)
  const params = new URLSearchParams({ labelIds: keys.id, maxResults: '25', includeSpamTrash: 'false' })
  if (source.cursor_data?.page) params.set('pageToken', source.cursor_data.page)
  let result
  try {
    result = await get('/messages?' + params)
  } catch (e) {
    if (e.status === 400 && source.cursor_data?.page)
      await query("update sources set cursor_data=null where id='gmail'")
    throw e
  }
  const ids = (result.messages || []).map((m) => m.id)
  const seen = new Set(
    (await query('select id from gmail_messages where account=$1 and id=any($2)', [keys.account, ids])).map(
      (r) => r.id,
    ),
  )
  let added = 0,
    skipped = 0
  for (const id of ids) {
    if (seen.has(id)) continue
    const meta = await get(
      '/messages/' + encodeURIComponent(id) + '?format=minimal&fields=labelIds,sizeEstimate',
    )
    if (
      !meta.labelIds?.includes(keys.id) ||
      meta.labelIds.some((l) => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(l))
    )
      continue
    if (!meta.sizeEstimate || meta.sizeEstimate > 8000000) {
      skipped++
      continue
    }
    const msg = await get(
      '/messages/' + encodeURIComponent(id) + '?format=raw&fields=labelIds,raw,internalDate',
    )
    if (
      !msg.labelIds?.includes(keys.id) ||
      msg.labelIds.some((l) => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(l))
    )
      continue
    const bytes = Buffer.from(msg.raw, 'base64url')
    try {
      const r = await parseMail(bytes)
      r.received = msg.internalDate ? new Date(+msg.internalDate).toISOString() : r.received
      const outcome = await ingest(r, 'gmail', { cfg, file: bytes, filename: 'enquiry.eml' })
      if (outcome.result === 'created') added++
      await query('insert into gmail_messages(account,id) values($1,$2) on conflict do nothing', [
        keys.account,
        id,
      ])
    } catch (e) {
      if (e instanceof z.ZodError || /^(Maximum|Email needs|Import marketplace)/.test(e.message)) {
        skipped++
        continue
      }
      throw e
    }
  }
  await query("update sources set cursor_data=$1 where id='gmail'", [
    result.nextPageToken ? { page: result.nextPageToken } : null,
  ])
  return {
    rows: [],
    message:
      'Gmail label only · ' +
      ids.length +
      ' messages checked · ' +
      added +
      ' new records' +
      (skipped ? ' · Partial coverage, ' + skipped + ' need manual review' : '') +
      (result.nextPageToken ? ' · More pages pending' : ''),
  }
}
export async function sendGoogle(keys, raw, fetcher = fetch) {
  if (!keys?.outbound) throw Error('Gmail sending disabled')
  const token = await access(keys, fetcher)
  const r = await call(
    base + '/messages/send',
    {
      method: 'POST',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: raw.toString('base64url') }),
    },
    fetcher,
  )
  if (!r.id) throw Error('No Gmail receipt')
}
