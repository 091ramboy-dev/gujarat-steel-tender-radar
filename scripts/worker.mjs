import { query, settings } from '../lib/db.mjs'
import { checkSource } from '../lib/sources.mjs'
import { schedule } from '../lib/reports.mjs'
import { setTimeout as wait } from 'node:timers/promises'
await settings()
const beat = () =>
  query('update settings set heartbeat=now()').catch(() => console.error('Unable to update heartbeat'))
setInterval(beat, 60000).unref()
do {
  try {
    await query('update settings set heartbeat=now()')
    await query('update settings set oauth_pending=null,oauth_expires=null where oauth_expires<now()')
    await query('delete from sessions where expires<now()')
    await query('delete from attempts where until_at<now()')
    await query(
      "update mail set state='uncertain',message='Interrupted delivery. Reconcile before any resend.' where state='sending' and updated<now()-interval '15 minutes'",
    )
    const sources = await query('select id from sources where enabled and next_at<=now()')
    for (const s of sources) await checkSource(s.id)
    await schedule()
  } catch (e) {
    console.error(new Date().toISOString(), 'Worker error', e.code || e.name)
  }
  if (process.argv.includes('--once')) break
  await wait(30000)
} while (true)
