import { createHmac, timingSafeEqual } from 'node:crypto'
import { one, query, vault, hash } from './db.mjs'
import { configured, sellerLead } from './sources.mjs'
import { ingest } from './leads.mjs'
const response = (t, s = 200) => new Response(t, { status: s, headers: { 'Cache-Control': 'no-store' } })
function valid(a, b) {
  return (
    !!a &&
    !!b &&
    Buffer.byteLength(a) === Buffer.byteLength(b) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  )
}
export async function receive(req, id, bytes) {
  const secret = await vault()
  if (
    !['website', 'inbox', 'indiamart', 'whatsapp'].includes(id) ||
    !configured(id, secret) ||
    !(await one('select enabled from sources where id=$1', [id]))?.enabled
  )
    return response('Unavailable', 404)
  const meta = id === 'whatsapp'
  const url = new URL(req.url)
  if (req.method === 'GET') {
    if (
      meta &&
      url.searchParams.get('hub.mode') === 'subscribe' &&
      valid(secret.metaVerify, url.searchParams.get('hub.verify_token'))
    )
      return response(url.searchParams.get('hub.challenge'))
    return response('Invalid verification', 403)
  }
  const stamp = req.headers.get('x-radar-timestamp')
  if (!meta && (!stamp || !/^\d+$/.test(stamp) || Math.abs(Date.now() / 1000 - Number(stamp)) > 300))
    return response('Stale', 403)
  const key = meta ? secret.metaSecret : secret.hooks?.[id]
  if (!key) return response('Unavailable', 404)
  const sig =
    'sha256=' +
    createHmac('sha256', key)
      .update(meta ? '' : stamp + '.')
      .update(bytes)
      .digest('hex')
  if (!valid(sig, req.headers.get(meta ? 'x-hub-signature-256' : 'x-radar-signature')))
    return response('Invalid signature', 403)
  const digest = hash(bytes)
  const accepted = await one(
    'insert into hook_receipts(source,digest) values($1,$2) on conflict do nothing returning digest',
    [id, digest],
  )
  if (!accepted) return response('Already received')
  try {
    const v = JSON.parse(bytes)
    let rows = []
    if (meta) {
      for (const change of v.entry?.flatMap((e) => e.changes) || []) {
        const data = change.value
        if (data.metadata?.phone_number_id !== secret.phoneId) continue
        for (const m of data.messages || []) {
          if (!m.text?.body) continue
          rows.push({
            sourceId: m.id,
            buyer: data.contacts?.find((x) => x.wa_id === m.from)?.profile?.name || 'Not shared',
            contact: m.from,
            original: m.text.body,
            title: m.text.body.slice(0, 100),
            received: new Date(+m.timestamp * 1000).toISOString(),
            type: 'prospect',
          })
        }
      }
    } else if (id === 'indiamart') rows = [sellerLead(v, secret.indiaScope)].filter(Boolean)
    else if (['inbox', 'website'].includes(id) && v.sourceId && v.original)
      rows = [
        {
          sourceId: v.sourceId,
          title: v.title,
          buyer: v.buyer,
          original: v.original,
          contact: v.contact,
          delivery: v.delivery,
          received: v.received,
          channel: v.request === true ? 'Direct' : 'Unknown',
          type: 'enquiry',
        },
      ]
    else throw new Error('Invalid relay payload')
    for (const row of rows) await ingest({ ...row, source: id }, 'webhook')
    await query(
      "update sources set last_ok=now(),checked=now(),state='ok',message='Signed event received. Business scope only.' where id=$1",
      [id],
    )
    return response('Received')
  } catch {
    await query('delete from hook_receipts where source=$1 and digest=$2', [id, digest])
    await query(
      "update sources set checked=now(),state='failed',message='Signed payload rejected. Check configuration.' where id=$1",
      [id],
    )
    return response('Invalid event', 422)
  }
}
