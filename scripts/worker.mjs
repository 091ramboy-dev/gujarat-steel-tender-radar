import { query, settings, pool } from '../lib/db.mjs'
import { src } from '../lib/core.mjs'
import { checkSource } from '../lib/sources.mjs'
import { schedule } from '../lib/reports.mjs'
import { setTimeout as wait } from 'node:timers/promises'

await settings()
const once = process.argv.includes('--once')
const busy = new Map()
let mailTask = null
let maintenanceAt = 0
const log = (area, e) => console.error(new Date().toISOString(), area, e.code || e.name)
async function maintenance() {
  await query('update settings set oauth_pending=null,oauth_expires=null where oauth_expires<now()')
  await query("delete from sessions where expires<now() or last_seen<now()-interval '1 hour'")
  await query('update sessions set pending_seed=null,pending_until=null where pending_until<now()')
  await query('delete from attempts where until_at<now()')
  await query(
    "update mail set state='uncertain',message='Interrupted delivery. Reconcile before any resend.' where state='sending' and updated<now()-interval '15 minutes'",
  )
  if (Date.now() >= maintenanceAt) {
    await query("delete from source_checks where at<now()-interval '30 days'")
    await query("delete from alert_reads where seen<now()-interval '90 days'")
    await query("delete from hook_receipts where received<now()-interval '7 days'")
    maintenanceAt = Date.now() + 3600000
  }
}
// A slow document or retailer endpoint must not hold up reminders or reports.
// Check at most two independent hosts at once. Each source also takes a PostgreSQL advisory lock.
async function feeds() {
  const due = await query('select id from sources where enabled and next_at<=now() order by next_at,id')
  for (const { id } of due) {
    const source = src(id)
    if (!['index', 'lms', 'gmail'].includes(source?.mode)) continue
    const host = new URL(source.url).hostname
    if (once) {
      await checkSource(id)
      continue
    }
    if (busy.has(host) || busy.size >= 2) continue
    const job = checkSource(id)
      .catch((e) => log(id, e))
      .finally(() => busy.delete(host))
    busy.set(host, job)
  }
}
do {
  try {
    await query('update settings set heartbeat=now()')
    await maintenance()
    await feeds()
    if (!mailTask)
      mailTask = schedule()
        .catch((e) => log('Report worker', e))
        .finally(() => {
          mailTask = null
        })
  } catch (e) {
    log('Worker', e)
    if (once) process.exitCode = 1
  }
  if (once) {
    await mailTask
    await pool().end()
    break
  }
  await wait(30000)
} while (true)
