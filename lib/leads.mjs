import { isDeepStrictEqual } from 'node:util'
import { query, transaction, settings, hash, audit, seal } from './db.mjs'
import { normalize, match } from './match.mjs'
import { health, unique } from './core.mjs'
function checkVersion(row, editing) {
  if (editing && (row?.id !== editing.id || row.version !== editing.version)) {
    throw Object.assign(Error('Stale record'), { code: 'RADAR_CONFLICT' })
  }
}
const norm = (v) => (v || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const idOf = (r) =>
  r.sourceId ||
  (!r.private && r.reference) ||
  hash([r.buyer, r.title, r.original, r.received, r.reference, r.delivery, JSON.stringify(r.items)].join('|'))
function conflicts(a, b) {
  const flags = []
  for (const k of ['deadline', 'deadlineDate', 'state', 'delivery', 'contact', 'pin', 'buyer', 'reference']) {
    if (a[k] && b[k] && a[k] !== 'Unverified' && b[k] !== 'Unverified' && norm(a[k]) !== norm(b[k]))
      flags.push('Sources disagree on ' + k)
  }
  for (const k of ['grades', 'products'])
    if (a[k].length && b[k].length && !isDeepStrictEqual(a[k].toSorted(), b[k].toSorted()))
      flags.push('Sources disagree on ' + k)
  for (const group of ['terms', 'items']) {
    const left = group === 'terms' ? [a.terms] : a.items,
      right = group === 'terms' ? [b.terms] : b.items
    for (const [i, item] of left.entries())
      for (const [k, v] of Object.entries(item)) {
        if (k !== 'evidence' && k !== 'description' && v && right[i]?.[k] && norm(v) !== norm(right[i][k]))
          flags.push('Sources disagree on ' + k)
      }
  }
  return unique(flags)
}
export async function ingest(input, actor, opts = {}) {
  const cfg = opts.cfg || (await settings())
  const r = normalize(input, cfg)
  const external = idOf(r)
  const scope =
    r.type === 'order'
      ? 'PO/' + norm(r.reference)
      : !r.private && !r.sourceId
        ? 'buyer/' + norm(r.buyer)
        : 'request'
  const key = hash([scope, r.source, external].join('|'))
  const canonical =
    r.type === 'order'
      ? 'order/' + hash(norm(r.buyer) + '|' + norm(r.reference))
      : r.private || !r.reference
        ? key
        : 'public/' + hash(norm(r.buyer) + '|' + norm(r.reference))
  const digest = hash(JSON.stringify(r) + (opts.file ? hash(opts.file) : ''))
  return transaction(async (q) => {
    await q("select pg_advisory_xact_lock(hashtext('radar:ingest'))")
    const [prev] = await q(
      'select * from leads where id=(select lead from identities where key=$1) or canonical=$2 order by created limit 1 for update',
      [key, canonical],
    )
    checkVersion(prev, opts.editing)
    const prior = prev?.record
    let id = prev?.id
    if (!id)
      [{ id }] = await q(
        'insert into leads(canonical,record,created) values($1,$2,coalesce($3,now())) returning id',
        [canonical, r, opts.at],
      )
    const [last] = await q(
      'select digest,data from revisions where lead=$1 and source=$2 and external=$3 order by id desc limit 1',
      [id, r.source, external],
    )
    if (opts.filename?.toLowerCase().endsWith('.eml') && last && ['inbox', 'justdial'].includes(r.source))
      return { id, result: 'duplicate' }
    if (actor === 'worker') {
      const [lastFetch] = await q(
        "select digest from revisions where lead=$1 and source=$2 and external=$3 and actor='worker' order by id desc limit 1",
        [id, r.source, external],
      )
      if (lastFetch?.digest === digest) return { id, result: 'duplicate' }
    }
    if (last?.digest === digest) return { id, result: 'duplicate' }
    await q('insert into identities(key,lead) values($1,$2) on conflict do nothing', [key, id])
    let kind = 'Original'
    if (prior) {
      const issues = conflicts(prior, r)
      const amendment =
        r.verified && ['Corrigendum', 'Extension', 'Cancellation', 'Award', 'Correction'].includes(r.revision)
      const conflict = issues.length && !amendment && !r.locked
      if (prior.locked && !r.locked && !r.verified)
        throw Error('Use a verified seller record to update a locked lead')
      kind = conflict
        ? 'Needs review'
        : r.state === 'Cancelled'
          ? 'Cancellation'
          : prior.deadline !== r.deadline && r.verified && r.deadline
            ? 'Deadline changed'
            : r.revision !== 'Original'
              ? r.revision
              : prior.source !== r.source
                ? 'Source linked'
                : 'Updated'
      const next = conflict ? { ...prior, flags: unique([...prior.flags, ...issues]) } : structuredClone(r)
      if (!conflict && !amendment && prior.source !== r.source && !r.locked) {
        for (const field of ['delivery', 'deadline', 'deadlineDate', 'contact', 'pin', 'reference'])
          if (!next[field] && prior[field]) next[field] = prior[field]
        next.flags = unique([...next.flags, ...prior.flags])
      }
      await q('update leads set record=$1,changed=coalesce($2,now()),change=$3 where id=$4', [
        next,
        opts.at,
        kind,
        id,
      ])
    }
    await q(
      'insert into revisions(lead,source,external,digest,data,actor,kind,at,attachment,filename) values($1,$2,$3,$4,$5,$6,$7,coalesce($8,now()),$9,$10)',
      [
        id,
        r.source,
        external,
        digest,
        r,
        actor,
        kind,
        opts.at,
        !r.locked && opts.file ? seal(opts.file) : null,
        r.locked ? null : opts.filename,
      ],
    )
    await audit(actor, kind, id, q)
    return { id, result: prior ? 'updated' : 'created' }
  })
}
export async function allLeads(cfg, now = Date.now(), viewer = false, id = null) {
  const rows = await query(
    "select l.*, exists(select 1 from revisions where lead=l.id and actor='gmail') as via_gmail,array(select distinct source from revisions where lead=l.id) as sources from leads l where ($1=false or record->>'private'='false') and ($2::uuid is null or l.id=$2) order by created desc",
    [viewer, id],
  )
  const states = Object.fromEntries(
    (await query('select id,enabled,state,minutes,last_ok from sources')).map((s) => [s.id, health(s, now)]),
  )
  return rows.map(({ record: r, ...meta }) => {
    if (viewer) {
      delete meta.owner
      delete meta.action
      delete meta.reminder
    }
    const m = match(r, cfg)
    const stale =
      (meta.via_gmail && ['Failed', 'Delayed'].includes(states.gmail)) ||
      meta.sources.some((s) => ['Failed', 'Delayed'].includes(states[s]))
    return {
      ...r,
      ...meta,
      local: m.local,
      district: m.district,
      products: m.products,
      grades: m.grades,
      flags: unique([...r.flags, ...m.flags]),
      relevant: m.relevant,
      exact: m.exact,
      reasons: m.reasons,
      stale,
    }
  })
}
export async function history(id, locked = false) {
  const revisions = await query(
    "select id,source,external,data,at,actor,kind,filename from revisions where lead=$1 and ($2=false or data->>'locked'='true') order by id desc",
    [id, locked],
  )
  const notes = await query('select at,author,body from notes where lead=$1 order by id desc', [id])
  return { revisions, notes: locked ? [] : notes }
}
export async function updateLead(id, changes, user) {
  await transaction(async (q) => {
    const [l] = await q('select * from leads where id=$1 for update', [id])
    if (!l) throw Error('No such lead')
    if (changes.version) checkVersion(l, { id, version: changes.version })
    if (
      changes.owner &&
      !(
        await q("select email from accounts where email=$1 and role!='viewer' and not disabled", [
          changes.owner,
        ])
      ).length
    )
      throw Error('Unknown owner')
    for (const k of ['stage', 'owner', 'action', 'reminder', 'saved'])
      if (k in changes) {
        await q('update leads set ' + k + '=$1 where id=$2', [changes[k], id])
        await audit(user, 'Set ' + k + (k === 'action' ? '' : ' to ' + (changes[k] ?? 'none')), id, q)
      }
    if (changes.note) {
      await q('insert into notes(lead,author,body) values($1,$2,$3)', [id, user, changes.note])
      await audit(user, 'Added note', id, q)
    }
  })
}
