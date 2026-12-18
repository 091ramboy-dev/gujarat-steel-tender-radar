import { checkGoogle } from './gmail.mjs'
import { extract } from './documents.mjs'
import { parse } from 'parse5'
import robotsParser from 'robots-parser'
import { query, one, pool, vault, settings, hash, seal, unseal } from './db.mjs'
import { sourceList, src, istDay, istTime, day } from './core.mjs'
import { normalize } from './match.mjs'
import { ingest } from './leads.mjs'
const compact = (s) => s.replace(/\s+/g, ' ').trim()
const ua = 'AartiTenderRadar/1.0'
function* descendants(root, name) {
  const stack = [root]
  while (stack.length) {
    const node = stack.pop()
    if (node.nodeName === name) yield node
    if (node.childNodes) for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i])
  }
}
const attr = (node, key) => node.attrs.find((a) => a.name === key)?.value
export function parseIndex(id, html) {
  const s = src(id),
    out = []
  const tree = parse(html)
  const label = (node) => compact([...descendants(node, '#text')].map((n) => n.value).join(' '))
  if (id === 'gsfc' || id === 'vmc') {
    const city = id === 'vmc'
    for (const a of descendants(tree, 'a')) {
      const raw = attr(a, 'href')?.replaceAll('\\', '/')
      if (!raw || !(city ? /^TenderNew\/.+\.pdf$/i : /^\/tender\/[^/]+\/?$/i).test(raw)) continue
      const url = new URL(raw, s.url)
      const title = label(a)
      if (!title || url.origin !== new URL(s.url).origin) continue
      let parent = a
      while (parent.parentNode && parent.nodeName !== 'li') parent = parent.parentNode
      const issue = !city && parent.nodeName === 'li' && label(parent).match(/\b\d\d\/\d\d\/\d{4}\b/)?.[0]
      const reference = city ? title.match(/\b\d{4}_\d+\b/)?.[0] : undefined
      out.push({
        source: id,
        sourceId: city ? hash(url.href + '|' + (reference || title)) : url.href,
        buyer: city ? s.name : 'Gujarat State Fertilizers & Chemicals',
        title,
        original: title,
        reference,
        url: url.href,
        links: [url.href],
        verified: true,
        type: /construction|installation|maintenance|fabrication|services/i.test(title)
          ? 'indirect'
          : 'tender',
        terms: issue ? { issue } : {},
        evidence: { title: s.url + ' · ' + title },
      })
    }
  } else
    for (const el of descendants(tree, 'tr')) {
      const cols = el.childNodes.filter((c) => c.nodeName === 'td')
      if (cols.length !== 5) continue
      const text = cols.map((c) => compact([...descendants(c, '#text')].map((n) => n.value).join(' ')))
      const dairy = id === 'dairy'
      if (dairy ? attr(cols[0], 'data-label') !== 'Tender ID' : !/^\d+$/.test(text[0])) continue
      const links = []
      for (const a of descendants(el, 'a')) {
        const raw = attr(a, 'href')
        if (!raw || !URL.canParse(raw, s.url)) continue
        const url = new URL(raw, s.url)
        if (url.protocol === 'https:' && !url.username && !links.includes(url.href)) links.push(url.href)
      }
      const reference = dairy ? text[0] : text[1].match(/IITGN\/[A-Z0-9._/-]+/i)?.[0]
      const title = text[dairy || id === 'gacl' ? 1 : 4]
      const dates = [...text[3].matchAll(/(\d\d)[-.\/](\d\d)[-.\/](\d{4})(?:\s+(\d\d:\d\d))?/g)]
      const last = dates.at(-1)
      const date = last && [last[3], last[2], last[1]].join('-')
      const changed = dates.length > 1 || /corrigendum|extention|extension/i.test(text[1])
      const cancelled = /\bcancell?(ed|ation)\b/i.test(text.join(' '))
      const delivery = title.match(/(?:delivery (?:at|to)|supply (?:at|to)|for use at)\s+(.+?)$/i)?.[1]
      if (!title || !text[3]) continue
      out.push({
        source: id,
        sourceId: reference || links[0] || hash(title),
        buyer: dairy
          ? 'Dudhsagar Dairy'
          : id === 'gacl'
            ? 'Gujarat Alkalies and Chemicals'
            : 'IIT Gandhinagar',
        reference,
        title,
        original: text.slice(1).join(' | '),
        url: s.url,
        links,
        verified: true,
        delivery,
        type: /fabrication|construction|installation|maintenance/i.test(title) ? 'indirect' : 'tender',
        terms: dairy ? { prebid: text[2] } : { issue: text[2] },
        state: cancelled ? 'Cancelled' : last?.[4] ? 'Open' : 'Unverified',
        revision: cancelled ? 'Cancellation' : changed ? 'Corrigendum' : 'Original',
        deadline: last?.[4] ? date + 'T' + last[4] : undefined,
        deadlineDate: date,
        evidence: { title: s.url + ' · ' + (reference || title), deadline: 'Closing column · ' + text[3] },
      })
    }
  if (!out.length) throw Error('No recognizable notice rows. Check the portal and parser.')
  // Desktop and mobile renderings can repeat the same exact source rows.
  return [...new Map(out.map((row) => [JSON.stringify(row), row])).values()]
}
async function request(url, headers = {}) {
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: { 'User-Agent': ua, ...headers },
  })
  if (res.status === 304) return res
  if (!res.ok) {
    const e = new Error('Upstream HTTP ' + res.status)
    const retry = res.headers.get('retry-after')
    if (retry) e.delay = Number(retry) * 1000 || Date.parse(retry) - Date.now()
    throw e
  }
  return res
}
async function read(res, binary = false) {
  let result = Buffer.alloc(0)
  for await (const chunk of res.body) {
    if (result.length + chunk.length > 6000000) throw Error('Index exceeds limit')
    result = Buffer.concat([result, chunk])
  }
  return binary ? result : result.toString()
}
export async function indexCheck(s) {
  const url = src(s.id).url,
    robots = new URL('/robots.txt', url).href
  let policy = ''
  try {
    policy = await read(await request(robots))
  } catch (e) {
    if (!['gsfc', 'vmc'].includes(s.id) || e.message !== 'Upstream HTTP 404') throw e
  }
  const rules = robotsParser(robots, policy)
  if (rules.isAllowed(url, ua) === false) throw Error('Automated access disallowed')
  const wait = rules.getCrawlDelay(ua)
  if (wait > 30) throw Error('Manual check required by crawl delay')
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait * 1000))
  const files = s.id === 'dairy' && process.env.PUBLIC_DAIRY_PDFS === '1'
  const res = await request(url, {
    ...(!files && s.etag && { 'If-None-Match': s.etag }),
    ...(!files && s.modified && { 'If-Modified-Since': s.modified }),
  })
  if (res.status === 304)
    return {
      message: 'Index unchanged · linked files unchecked',
      etag: s.etag,
      modified: s.modified,
      rows: [],
    }
  const rows = parseIndex(s.id, await read(res))
  return {
    rows,
    files,
    rules,
    wait,
    etag: res.headers.get('etag'),
    modified: res.headers.get('last-modified'),
  }
}
// Fixed public upload origin only. Never follow redirects, user URLs or external document hosts.
async function publicFile(row, index, budget) {
  const url = row.links.find((x) =>
    /^https:\/\/dudhsagardairy\.coop\/wp-content\/uploads\/[a-z0-9_./%()-]+\.pdf$/i.test(x),
  )
  if (!url || index.rules.isAllowed(url, ua) === false) return null
  let cached = await one('select * from public_files where url=$1', [url])
  if (!cached || Date.now() - cached.checked > day) {
    if (!budget.left) return null
    budget.left--
    await new Promise((resolve) => setTimeout(resolve, Math.max(2, index.wait || 0) * 1000))
    const res = await request(url)
    if (!res.headers.get('content-type')?.includes('application/pdf')) throw Error('Unexpected document type')
    const bytes = await read(res, true),
      digest = hash(bytes)
    if (cached?.digest === digest) await query('update public_files set checked=now() where url=$1', [url])
    else {
      const pages = await extract(bytes, 'Tender-' + row.sourceId + '.pdf')
      cached = await one(
        'insert into public_files(url,digest,pages,body) values($1,$2,$3,$4) on conflict(url) do update set checked=now(),digest=$2,pages=$3,body=$4 returning *',
        [url, digest, JSON.stringify(pages), seal(bytes)],
      )
    }
  }
  row.pages = cached.pages
  return { file: unseal(cached.body), filename: 'Tender-' + row.sourceId + '.pdf' }
}
export function sellerLead(v, scope) {
  const type = scope?.[v.QUERY_TYPE]
  if (!v.UNIQUE_QUERY_ID || !['Direct', 'BuyLead'].includes(type)) return null
  const locked = !!(
    v.IS_LOCKED === true ||
    /^(1|yes|true|locked)$/i.test(String(v.IS_LOCKED)) ||
    /\*/.test(v.SENDER_MOBILE || '') ||
    (type === 'BuyLead' && !/^(0|no|false|unlocked)$/i.test(String(v.IS_LOCKED)))
  )
  const t = v.QUERY_TIME?.replace(' ', 'T')
  return {
    source: 'indiamart',
    sourceId: String(v.UNIQUE_QUERY_ID),
    buyer: v.SENDER_COMPANY || v.SENDER_NAME || 'Not shared',
    channel: type,
    title: v.SUBJECT || v.QUERY_PRODUCT_NAME || 'Seller enquiry',
    original: v.QUERY_MESSAGE || '',
    buyerAddress: v.SENDER_ADDRESS,
    contact: [v.SENDER_MOBILE, v.SENDER_EMAIL].filter(Boolean).join(' '),
    received: t,
    type: 'enquiry',
    locked,
  }
}
async function sellerCheck(s, secret) {
  if (!configured('indiamart', secret) || secret.indiaPush) throw Error('Seller polling not configured')
  const now = Date.now(),
    since = s.last_ok ? +new Date(s.last_ok) - 60000 : now - day
  if (now - since > 6 * day) throw Error('Backfill with an authorized export and reset the cursor')
  const format = (t) => istDay(t) + ' ' + istTime(t) + ':00'
  const params = new URLSearchParams({
    glusr_crm_key: secret.indiaKey,
    start_time: format(since),
    end_time: format(now),
  })
  const result = JSON.parse(
    await read(await request('https://mapi.indiamart.com/wservce/crm/crmListing/v2/?' + params)),
  )
  if (+result.CODE !== 200 || !Array.isArray(result.RESPONSE) || result.RESPONSE.length >= 1000)
    throw Error('Verify seller scope, response and paging limits')
  const rows = result.RESPONSE.map((v) => sellerLead(v, secret.indiaScope)).filter(Boolean)
  return {
    rows,
    message:
      'Seller feed only · ' +
      rows.length +
      ' accepted · ' +
      (result.RESPONSE.length - rows.length) +
      ' outside mapped scope',
  }
}
export function configured(id, secret) {
  if (id === 'gmail') return !!secret.gmail?.refresh
  if (id === 'indiamart')
    return !!(
      Object.values(secret.indiaScope || {}).some((v) => ['Direct', 'BuyLead'].includes(v)) &&
      (secret.indiaPush ? secret.hooks?.indiamart : secret.indiaKey)
    )
  if (id === 'whatsapp') return !!(secret.metaSecret && secret.phoneId && secret.metaVerify)
  return !!secret.hooks?.[id]
}
export async function checkSource(id, adapter) {
  const client = await pool().connect()
  try {
    const {
      rows: [lock],
    } = await client.query('select pg_try_advisory_lock(hashtext($1)) as ok', ['feed:' + id])
    if (!lock.ok) return
    const s = await one('select * from sources where id=$1', [id])
    if (!s?.enabled || Date.now() < +s.next_at) return
    const cfg = await settings(),
      secret = await vault()
    const index = src(id).mode === 'index'
    if (!index && id !== 'gmail' && (id !== 'indiamart' || secret.indiaPush)) return
    try {
      const result = adapter
        ? await adapter(s)
        : id === 'gmail'
          ? await checkGoogle(s, secret.gmail, cfg)
          : index
            ? await indexCheck(s)
            : await sellerCheck(s, secret)
      let imported = 0,
        parsed = 0
      const budget = { left: 1 },
        snapshot = []
      for (const row of result.rows) {
        let attachment = null
        if (result.files) {
          try {
            attachment = await publicFile(row, result, budget)
            if (attachment) parsed++
          } catch (e) {
            if (e.delay || e.message?.startsWith('Upstream HTTP 429')) throw e
          }
          if (!attachment) {
            // A missing attachment must not hide a changed deadline or a cancellation.
            const prior = await one(
              'select data from revisions where source=$1 and external=$2 and attachment is not null order by id desc limit 1',
              [id, row.sourceId],
            )
            if (
              prior &&
              prior.data.original === row.original &&
              JSON.stringify(prior.data.links) === JSON.stringify(row.links)
            )
              attachment = { file: null, cached: true }
          }
        }
        const record = normalize(row, cfg)
        if (index)
          snapshot.push({
            sourceId: row.sourceId,
            title: row.title,
            reference: row.reference,
            buyer: row.buyer,
            url: row.links?.[0] || row.url,
            original: row.original,
            deadline: row.deadline,
            deadlineDate: row.deadlineDate,
            issue: row.terms?.issue,
            state: row.state,
            relevant: record.relevant,
            type: row.type,
          })
        if (attachment?.cached) continue
        if (
          index &&
          !record.relevant &&
          !(await one('select id from revisions where source=$1 and external=$2 limit 1', [id, row.sourceId]))
        )
          continue
        if ((await ingest(row, 'worker', { cfg, ...attachment })).result !== 'duplicate') imported++
      }
      const message =
        result.message ||
        result.rows.length +
          ' index rows checked · ' +
          imported +
          ' new or changed matches · ' +
          (result.files
            ? parsed + ' PDFs checked, remaining attachments unchecked'
            : 'linked files unchecked')
      await query(
        "update sources set last_ok=now(),checked=now(),state='ok',failures=0,message=$2,etag=$3,modified=$4,snapshot=coalesce($5,snapshot),next_at=now()+minutes*interval '1 minute' where id=$1",
        [id, message, result.etag, result.modified, snapshot.length ? JSON.stringify(snapshot) : null],
      )
      return message
    } catch (e) {
      const blocked =
        index &&
        /^(Automated access disallowed|Manual check required|Upstream HTTP (401|403|451))/.test(e.message)
      const delay = Math.max(
        id === 'indiamart' ? s.minutes * 60000 : 0,
        e.delay || 0,
        Math.min(21600000, 300000 * 2 ** Math.min(s.failures, 7)),
      )
      const message =
        /^(Gmail returned|Gmail authorization|No recognizable|Upstream HTTP|Verify seller|Backfill|Automated access|Manual check|Index exceeds)/.test(
          e.message,
        )
          ? e.message
          : 'Check failed · verify network, access or source format'
      await query(
        "update sources set enabled=case when $4 then false else enabled end,checked=now(),failures=failures+1,state='failed',message=$2,next_at=now()+$3*interval '1 millisecond' where id=$1",
        [
          id,
          blocked
            ? message + ' · checks paused. Verify permission before re-enabling. Manual import available.'
            : message,
          delay,
          blocked,
        ],
      )
      return message
    }
  } finally {
    await client.query('select pg_advisory_unlock_all()')
    client.release()
  }
}
export async function refresh(id) {
  const secret = await vault()
  const ids = sourceList
    .filter(
      (s) =>
        (s.mode === 'index' || s.id === 'gmail' || (s.id === 'indiamart' && !secret.indiaPush)) &&
        (!id || id === s.id),
    )
    .map((s) => s.id)
  const rows = await query(
    "update sources set next_at=now() where id=any($1) and enabled and state!='failed' and (checked is null or checked<now()-interval '5 minutes') and (id!='indiamart' or next_at<=now()) returning id",
    [ids],
  )
  return rows.length
    ? 'Queued ' + rows.length + ' checks for the worker'
    : 'No checks eligible · access limits and retry periods apply'
}
