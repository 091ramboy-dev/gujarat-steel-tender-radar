'use client'
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlarmClock,
  BellRing,
  CheckCheck,
  ChevronRight,
  Clock3,
  CloudOff,
  Radio,
  RotateCcw,
  UserCheck,
} from 'lucide-react'
import { age, alerts, closing, due, fmt, health, src, status, nextStep } from '../lib/core.mjs'
import { Dialog, Empty, Pill } from './widgets'

export function remaining(t, now) {
  const minutes = Math.ceil((Date.parse(t) - now) / 60000)
  if (minutes <= 0) return 'Due now'
  if (minutes < 60) return minutes + ' min'
  if (minutes < 24 * 60) return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'
  return Math.floor(minutes / 1440) + 'd ' + Math.floor((minutes % 1440) / 60) + 'h'
}
const moment = (v) => Date.parse(v) || 0
function collect(data, now) {
  if (!data) return []
  const seen = new Set(data.seen)
  const events = []
  for (const l of data.leads) {
    for (const title of alerts(l, now)) {
      const code = title.toLowerCase().replace(/[^a-z]/g, '')
      const when =
        title === 'Follow-up due'
          ? l.reminder
          : title === 'New match'
            ? l.created
            : ['Closing soon', 'Urgent small enquiry'].includes(title)
              ? l.deadline
              : l.changed
      const key = l.id + ':' + code + ':' + moment(when)
      events.push({ l, title, key, when, seen: seen.has(key) })
    }
  }
  for (const s of data.sources) {
    const state = health(s, now)
    if (!['Delayed', 'Failed'].includes(state)) continue
    const key = 'source:' + s.id + ':' + state + ':' + moment(s.last_ok)
    events.push({ key, title: src(s.id).name + ' · ' + state, s, when: s.checked, seen: seen.has(key) })
  }
  return events.sort((a, b) => Number(a.seen) - Number(b.seen) || moment(b.when) - moment(a.when))
}

export function useUpdates({ data, now, setNow, load, api, expire, toast }) {
  const [state, setState] = useState('Connecting'),
    [desktop, optIn] = useState(false)
  const [pulse, stamp] = useState(0)
  const session = data?.user.session
  const recent = useRef(null),
    callbacks = useRef({})
  const events = collect(data, now)
  const unread = events.filter((e) => !e.seen)
  callbacks.current = { load, expire, toast, lockAt: data?.lockAt }
  useEffect(() => {
    recent.current = null
    if (!session) return
    let ended = false,
      stream,
      timer,
      lastPulse = 0,
      lastFetch = Date.now(),
      touchAt = Date.now(),
      pollTimer,
      reconnectTimer,
      opening = 0,
      retry = 1500
    const refresh = () => {
      if (ended) return
      lastFetch = Date.now()
      callbacks.current.load()
    }
    const change = () => {
      if (!timer)
        timer = setTimeout(() => {
          timer = null
          refresh()
        }, 260)
    }
    const revoke = () => {
      if (ended) return
      ended = true
      stream?.close()
      callbacks.current.expire()
    }
    const heard = () => {
      retry = 1500
      lastPulse = Date.now()
      stamp(lastPulse)
      setState('Live')
    }
    const fallback = () => {
      if (ended) return
      lastPulse = 0
      setState(navigator.onLine ? 'Polling' : 'Offline')
    }
    function disconnect() {
      clearTimeout(reconnectTimer)
      stream?.close()
      stream = null
      opening = 0
      fallback()
    }
    // Some proxies close streams permanently (HTTP 204 or a failed handshake).
    // Retry those explicitly, and restart open streams that have stopped sending heartbeats.
    function retryStream() {
      if (ended) return
      disconnect()
      if (!navigator.onLine || !window.EventSource) return
      reconnectTimer = setTimeout(connect, retry + Math.random() * 400)
      retry = Math.min(60000, retry * 2)
    }
    function connect() {
      if (ended) return
      clearTimeout(reconnectTimer)
      stream?.close()
      if (!navigator.onLine || !window.EventSource) {
        fallback()
        return
      }
      setState('Connecting')
      opening = Date.now()
      const active = (stream = new EventSource('/api/live'))
      stream.addEventListener('ready', () => {
        heard()
        change()
      })
      stream.addEventListener('pulse', heard)
      stream.addEventListener('changed', () => {
        heard()
        change()
      })
      stream.addEventListener('revoked', revoke)
      stream.onerror = () => {
        if (ended || active !== stream) return
        if (active.readyState === EventSource.CLOSED) change()
        retryStream()
      }
    }
    function touch() {
      if (ended || !navigator.onLine || Date.now() - touchAt < 60000) return
      touchAt = Date.now()
      api('touch', {})
        .then(() => {
          if (callbacks.current.lockAt - Date.now() < 240000) change()
        })
        .catch((e) => {
          if (e.status === 401) revoke()
        })
    }
    function wake() {
      if (document.hidden || ended) return
      if (!lastPulse || Date.now() - lastPulse > 45000) connect()
      change()
    }
    connect()
    pollTimer = setInterval(() => {
      if (ended) return
      const t = Date.now()
      setNow(t)
      if (stream && t - (lastPulse || opening) > 45000) retryStream()
      if (t - lastFetch >= (lastPulse && t - lastPulse < 45000 ? 120000 : 15000)) refresh()
    }, 5000)
    const activity = ['pointerdown', 'keydown', 'wheel', 'touchstart']
    activity.forEach((k) => window.addEventListener(k, touch, { passive: true }))
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    window.addEventListener('offline', disconnect)
    return () => {
      ended = true
      clearTimeout(timer)
      clearTimeout(reconnectTimer)
      clearInterval(pollTimer)
      stream?.close()
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('offline', disconnect)
      activity.forEach((k) => window.removeEventListener(k, touch))
    }
  }, [session])
  useEffect(() => {
    if (!session) return
    const prev = recent.current
    recent.current = new Set(events.map((e) => e.key))
    if (!prev) return
    const fresh = unread.filter((e) => !prev.has(e.key))
    if (!fresh.length) return
    const title = fresh.length === 1 ? 'New Radar alert' : fresh.length + ' new Radar alerts'
    if (document.hidden && desktop && window.Notification?.permission === 'granted') {
      try {
        const n = new Notification(title, {
          body: 'Open Tender Radar to review updates.',
          tag: 'radar-activity',
        })
        n.onclick = () => {
          window.focus()
          n.close()
        }
      } catch {}
    } else if (!document.hidden) callbacks.current.toast(title + ' · Check notifications')
  }, [data, now])
  useEffect(() => {
    optIn(false)
  }, [session])
  async function desktops() {
    if (desktop) {
      optIn(false)
      return ''
    }
    if (!window.Notification) return 'This browser does not support desktop notifications.'
    try {
      if ((await Notification.requestPermission()) === 'granted') {
        optIn(true)
        return ''
      }
    } catch {}
    return 'Notifications are blocked. Check browser permissions for this site.'
  }
  async function mark(list) {
    const keys = list.filter((e) => !e.seen).map((e) => e.key)
    if (!keys.length) return
    try {
      for (let i = 0; i < keys.length; i += 500) await api('read-alerts', { events: keys.slice(i, i + 500) })
      await load()
    } catch {
      toast('Could not update read status')
    }
  }
  return { state, pulse, events, unread, mark, desktops, desktop }
}
export function ConnectionBadge({ stream, error, show }) {
  const state = error ? 'Offline' : stream.state
  return (
    <button
      className={'syncBadge ' + state.toLowerCase()}
      aria-label={'Dashboard updates · ' + state}
      onClick={() => show('connection')}
    >
      <i />
      {state}
    </button>
  )
}
export function ConnectionDialog({ stream, data, now, close, go, load, error, browse }) {
  const checks = data.sources.filter((s) => s.enabled)
  return (
    <Dialog title="Dashboard updates" close={close}>
      <div className="pad stack">
        <div className="securityBox stack">
          <h3>
            {error || stream.state === 'Offline' ? <CloudOff size={18} /> : <Activity size={18} />}{' '}
            {error ? 'Offline' : stream.state}
          </h3>
          <p>
            {error ||
              (stream.state === 'Live'
                ? 'New records and team edits appear as soon as the server saves them.'
                : 'The dashboard checks for changes every 15 seconds while the live connection recovers.')}
          </p>
          <small>
            Last sync · {fmt(data.synced)} IST
            <br />
            Last signal · {stream.pulse ? fmt(stream.pulse) : 'Waiting'} &nbsp; Worker ·{' '}
            {age(data.worker, now)}
          </small>
        </div>
        <h3>Scheduled sources</h3>
        <p>These checks have their own schedules. Network delays and access limits can affect coverage.</p>
        {checks.map((s) => (
          <div className="device between" key={s.id}>
            <div>
              <b>{src(s.id).name}</b>
              <small>
                {health(s, now)} · {age(s.last_ok, now)}
              </small>
              {['index', 'gmail'].includes(src(s.id).mode) && (
                <small>
                  {s.state === 'failed' ? 'Retry' : 'Next check'} · {fmt(s.next_at)} IST
                </small>
              )}
            </div>
            {s.notices ? <button onClick={() => browse(s.id)}>{s.notices} notices</button> : null}
          </div>
        ))}
        <div className="row wrap">
          <button onClick={() => load()}>
            <RotateCcw />
            Sync dashboard
          </button>
          <button className="primary" onClick={() => go('Source Health')}>
            <Radio />
            Source health
          </button>
        </div>
      </div>
    </Dialog>
  )
}
export function AlertsDialog({ stream, go, open, close, now }) {
  const [only, filter] = useState(false),
    [error, show] = useState('')
  const items = only ? stream.unread : stream.events
  return (
    <Dialog title="Notifications" close={close}>
      <div className="pad stack">
        <div className="between">
          <label className="check">
            <input type="checkbox" checked={only} onChange={(e) => filter(e.target.checked)} /> Unread (
            {stream.unread.length})
          </label>
          <button disabled={!stream.unread.length} onClick={() => stream.mark(stream.unread)}>
            <CheckCheck /> Mark all read
          </button>
        </div>
        {!items.length && (
          <Empty
            title={only ? 'You’re up to date' : 'No alerts'}
            hint="Matches, changes, deadlines, reminders and source failures appear here."
          />
        )}
        {items.map((e) => (
          <button
            key={e.key}
            className={'notification alertLine ' + (e.seen ? '' : 'unread')}
            onClick={() => {
              stream.mark([e])
              if (e.l) open(e.l)
              else go('Source Health')
            }}
          >
            <span className="lines">
              <b>{e.title}</b>
              <small>{e.l ? e.l.title + ' · ' + e.l.buyer : e.s.message}</small>
              <small>
                {e.title === 'Closing soon' ? 'Closes in ' + remaining(e.when, now) : fmt(e.when) + ' IST'}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
        <button onClick={async () => show(await stream.desktops())}>
          <BellRing />
          {stream.desktop ? 'Disable desktop alerts' : 'Enable desktop alerts'}
        </button>
        <small>Optional for this tab while it’s open. Desktop alerts omit buyer and lead details.</small>
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}

export function Tasks({ data, now, open, submit, busy }) {
  const [scope, setScope] = useState('My queue')
  const available = data.leads.filter(
    (l) =>
      l.relevant &&
      !l.locked &&
      !['prospect', 'award'].includes(l.type) &&
      !['Cancelled', 'Lost', 'Won', 'Skipped', 'Expired'].includes(status(l, now)),
  )
  const my = (l) => l.owner === data.user.email
  const items = available.filter(
    (l) =>
      due(l, now) ||
      closing(l, now) ||
      l.reminder ||
      my(l) ||
      l.saved ||
      ((l.local || l.district === 'Unclear') && ['tender', 'enquiry', 'indirect', 'order'].includes(l.type)),
  )
  const groups = {
    'My queue': my,
    'Due now': (l) => due(l, now),
    'Closing soon': (l) => closing(l, now),
    Unassigned: (l) => !l.owner,
    All: () => true,
  }
  const important = (l) => Math.min(moment(l.deadline) || Infinity, moment(l.reminder) || Infinity)
  const rows = items
    .filter(groups[scope])
    .sort((a, b) => important(a) - important(b) || moment(b.created) - moment(a.created))
  function change(l, patch) {
    submit('update/' + l.id, { version: l.version, ...patch })
  }
  return (
    <section className="box stack taskBoard">
      <div className="row wrap">
        {Object.entries(groups).map(([label, test]) => (
          <button className={scope === label ? 'accent' : ''} key={label} onClick={() => setScope(label)}>
            {label} · {items.filter(test).length}
          </button>
        ))}
      </div>
      {!rows.length && (
        <Empty title="Nothing in this queue" hint="Check unassigned work or add a follow-up from a record." />
      )}
      {rows.map((l) => (
        <article key={l.id} className="task">
          <div className="between">
            <div>
              <button className="plain taskName" onClick={() => open(l)}>
                {l.title}
              </button>
              <small>
                {l.buyer} · {l.district} · {data.users.find((u) => u.email === l.owner)?.name || 'Unassigned'}
              </small>
            </div>
            <Pill value={status(l, now)} />
          </div>
          <p>{nextStep(l, now)}</p>
          <div className="row wrap taskTime">
            {l.reminder && (
              <span className={due(l, now) ? 'urgent' : ''}>
                <AlarmClock size={15} /> {due(l, now) ? 'Overdue · ' : 'Follow-up · '}
                {fmt(l.reminder)}
              </span>
            )}
            {l.deadline && (
              <span className={closing(l, now) ? 'urgent' : ''}>
                <Clock3 size={15} /> {l.private ? 'Required' : 'Closes'} {fmt(l.deadline)}{' '}
                {moment(l.deadline) > now ? ' · ' + remaining(l.deadline, now) + ' left' : ''}
              </span>
            )}
          </div>
          <div className="row wrap">
            {!l.owner && (
              <button disabled={busy} onClick={() => change(l, { owner: data.user.email })}>
                <UserCheck />
                Assign to me
              </button>
            )}
            {(!l.owner || my(l)) && (
              <>
                <button
                  disabled={busy}
                  onClick={() => change(l, { reminder: new Date(Date.now() + 3600000).toISOString() })}
                >
                  {due(l, now) ? 'Snooze 1 hour' : 'Remind in 1 hour'}
                </button>
                {l.reminder && (
                  <button disabled={busy} onClick={() => change(l, { reminder: null })}>
                    Clear reminder
                  </button>
                )}
              </>
            )}
            <button className="plain" onClick={() => open(l)}>
              Open record <ChevronRight size={14} />
            </button>
          </div>
        </article>
      ))}
    </section>
  )
}
export function CheckHistory({ api, row }) {
  const [visible, toggle] = useState(false),
    [rows, set] = useState([]),
    [error, show] = useState('')
  useEffect(() => {
    let live = true
    if (visible)
      api('checks/' + row.id)
        .then(({ rows }) => {
          if (live) {
            set(rows)
            show('')
          }
        })
        .catch(() => {
          if (live) show('History unavailable')
        })
    return () => {
      live = false
    }
  }, [visible, row.checked])
  return (
    <details className="historyPanel" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>
        Check history ·{' '}
        {row.checks
          ? row.successes + ' of ' + row.checks + ' successful in the last 24 hours'
          : 'No checks in the last 24 hours'}
      </summary>
      {visible && (
        <div className="stack">
          <small>
            Up to 60 recent observations · 30-day retention · IST. Missing intervals are unchecked.
          </small>
          {error ? (
            <p>{error}</p>
          ) : !rows.length ? (
            <p>No recent observations</p>
          ) : (
            <>
              <div className="runChart" aria-label="Recent source checks, oldest first">
                {rows.toReversed().map((r) => (
                  <i key={r.at} className={r.state} title={fmt(r.at) + ' · ' + r.message} />
                ))}
              </div>
              <small>Green indicates a successful check. Red indicates a failure.</small>
              <div className="checkTable">
                {rows.map((r) => (
                  <div className="device" key={r.at}>
                    <b>
                      {fmt(r.at)} · {r.state === 'ok' ? 'Success' : 'Failed'}
                    </b>
                    <small>{r.message}</small>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </details>
  )
}
