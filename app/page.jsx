'use client'
import { SaveViews } from './Personal'
import Account from './Account'
import { AlertsDialog, ConnectionBadge, ConnectionDialog, Tasks, remaining, useUpdates } from './Live'
import { useEffect, useState, useRef } from 'react'
import {
  LayoutDashboard,
  Landmark,
  MessagesSquare,
  PackageCheck,
  Bookmark,
  CalendarDays,
  ChartNoAxesCombined,
  Radio,
  Settings,
  PanelLeft,
  Bell,
  ChevronDown,
  RefreshCw,
  Plus,
  FileText,
  Clock3,
  Search,
  SlidersHorizontal,
  Download,
  ChevronLeft,
  ChevronRight,
  MapPin,
  ShieldCheck,
  Eye,
  EyeOff,
  ArrowRight,
  Mail,
  ListChecks,
  X,
  ArrowUpDown,
  CalendarClock,
  Check,
  AlertTriangle,
  ChevronUp,
  ChevronsUpDown,
  List,
} from 'lucide-react'
import { Brand, Mill, Source, Steel } from './Art'
import { Calendar, Dialog, Empty, Select, Pill, csv } from './widgets'
import { Coverage, MailImport, NoticeBrowser } from './Connections'
import { Detail, NewLead, Reports, Sources, Preferences } from './panels'
import {
  active,
  closing,
  day,
  districts,
  due,
  fmt,
  health,
  istDay,
  quantity,
  rank,
  sourceList,
  src,
  status,
  types,
  unique,
} from '../lib/core.mjs'
const menu = [
  ['Overview', LayoutDashboard],
  ['Public Tenders', Landmark],
  ['Private Leads', MessagesSquare],
  ['Confirmed Orders', PackageCheck],
  ['Watchlist', Bookmark],
  ['Deadline Calendar', CalendarDays],
  ['Reports', ChartNoAxesCombined],
  ['Source Health', Radio],
  ['Settings', Settings],
  ['Action queue', ListChecks],
]
async function request(path, body, session) {
  const binding = session ? { 'X-Radar-Session': session } : {}
  const r = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          body: JSON.stringify(body),
          headers: { ...binding, 'X-Radar': '1', 'Content-Type': 'application/json' },
        }
      : { headers: binding, cache: 'no-store', signal: AbortSignal.timeout(15000) },
  )
  const result = await r.json()
  if (!r.ok)
    throw Object.assign(Error(result.error || 'Request failed'), {
      status: r.status,
      setup: result.setup,
      mfa: result.mfa,
    })
  return result
}
const scopes = ['All opportunities', 'New today', 'Closing soon', 'Changed', 'Saved']
function Spark({ data, color }) {
  const max = Math.max(...data, 1),
    min = Math.min(...data)
  const p = data.map((v, i) => [i * 8, 31 - (26 * (v - min)) / Math.max(max - min, 1)])
  const d = p.reduce(
    (line, [x, y], i) =>
      i
        ? line + ' C ' + (x - 4) + ' ' + p[i - 1][1] + ', ' + (x - 4) + ' ' + y + ', ' + x + ' ' + y
        : 'M0 ' + y,
    '',
  )
  return (
    <svg
      className="spark"
      width="105"
      height="40"
      viewBox="0 0 104 40"
      preserveAspectRatio="none"
      aria-label="Activity by day over the past two weeks"
    >
      <defs>
        <linearGradient id={color} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={'var(--' + color + ')'} stopOpacity=".21" />
          <stop offset="1" stopColor={'var(--' + color + ')'} stopOpacity=".01" />
        </linearGradient>
      </defs>
      <path d={d + ' V40H0Z'} fill={'url(#' + color + ')'} />
      <path d={d} stroke={'var(--' + color + ')'} strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  )
}
function Metrics({ list, n, filter, choose, sources }) {
  const cards = [
    ['Open tenders', FileText, 'blue', (l) => l.type === 'tender' && active(l, n), 'Verified local tenders'],
    [
      'Private enquiries',
      MessagesSquare,
      'violet',
      (l) => l.type === 'enquiry' && l.local && l.relevant && !l.locked,
      'Received enquiries · open status varies',
    ],
    ['Closing soon', Clock3, 'orange', (l) => closing(l, n), 'Next 72 hours'],
    ['Follow-ups due', CalendarClock, 'teal', (l) => due(l, n), 'Outstanding reminders'],
  ]
  return (
    <div className="metrics">
      {cards.map(([name, I, c, test, hint], i) => {
        const rows = list.filter(test)
        const unchecked =
          !rows.length &&
          i < 2 &&
          !sources.some((s) => s.last_ok && s.enabled && src(s.id).private === (i === 1))
        const data = Array.from(
          { length: 14 },
          (_, j) => rows.filter((l) => istDay(l.created) === istDay(n - (13 - j) * day)).length,
        )
        return (
          <button
            className={'metric ' + c + (filter === name ? ' selected' : '')}
            key={name}
            onClick={() => choose(name)}
            title={hint}
          >
            <span>
              <i>
                <I size={19} />
              </i>
              {name}
            </span>
            <div>
              <strong>{unchecked ? '—' : rows.length}</strong>
              {unchecked ? (
                <small>Unchecked</small>
              ) : rows.length ? (
                <Spark data={data} color={c} />
              ) : (
                <small>No records</small>
              )}
            </div>
          </button>
        )
      })}
    </div>
  )
}
function cutoff(l, n) {
  if (!l.deadline) return <span className="muted">{l.deadlineDate || '—'}</span>
  const urgent = closing(l, n)
  return (
    <div className={'lines' + (urgent ? ' urgent' : '')}>
      <b>{fmt(l.deadline, { day: '2-digit', month: 'short', year: 'numeric' })}</b>
      {urgent && <small>{remaining(l.deadline, n)} left</small>}
      <small>{fmt(l.deadline, { hour: 'numeric', minute: '2-digit', hour12: true })}</small>
    </div>
  )
}
function matchesScope(l, scope, n) {
  switch (scope) {
    case 'Open tenders':
      return l.type === 'tender' && active(l, n)
    case 'Private enquiries':
      return l.type === 'enquiry' && l.local && l.relevant && !l.locked
    case 'Follow-ups due':
      return due(l, n)
    case 'Closing soon':
      return closing(l, n)
    case 'New today':
      return istDay(l.created) === istDay(n)
    case 'Changed':
      return !!l.changed && l.change !== 'Source linked'
    case 'Saved':
      return l.saved
    default:
      return true
  }
}
function Login({ submit, busy, setup }) {
  const [visible, toggle] = useState(false),
    [mfa, challenge] = useState(false)
  return (
    <div className="gateway">
      <section className="industrial">
        <Brand />
        <div className="headline">
          <div className="eyebrow">
            <span /> PROCUREMENT WORKSPACE
          </div>
          <h1>
            Gujarat Steel
            <br />
            Tender Radar<span>.</span>
          </h1>
          <p>Public tenders, buyer enquiries and order follow-ups for Aarti Enterprise.</p>
        </div>
        <Mill />
        <div className="cities">
          <MapPin size={17} /> Ahmedabad <i /> Vadodara <i /> Gandhinagar
        </div>
      </section>
      <section className="signinPane">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit(setup ? 'activate' : 'login', Object.fromEntries(new FormData(e.currentTarget))).then(
              (e) => {
                if (e?.mfa) challenge(true)
              },
            )
          }}
        >
          <div className="security">
            <ShieldCheck size={20} /> Private workspace
          </div>
          <h2>{setup ? 'Set up your account' : 'Welcome back'}</h2>
          <p>
            {setup
              ? 'Use the one-time setup code to create the first administrator account.'
              : 'Sign in to manage tenders and buyer enquiries.'}
          </p>
          {setup && (
            <>
              <label>
                Setup code
                <input
                  name="code"
                  type="password"
                  autoComplete="one-time-code"
                  placeholder="Enter your one-time code"
                  required
                />
              </label>
              <label>
                Full name
                <input name="name" autoComplete="name" placeholder="Your name" maxLength={120} required />
              </label>
            </>
          )}
          <label>
            Work email
            <input name="email" type="email" placeholder="you@company.com" autoComplete="username" required />
          </label>
          <label>
            {setup ? 'Create password' : 'Password'}
            <span className="pass">
              <input
                type={visible ? 'text' : 'password'}
                name="password"
                autoComplete={setup ? 'new-password' : 'current-password'}
                required
                minLength={setup ? 12 : 1}
                maxLength={512}
                placeholder={setup ? 'At least 12 characters' : 'Enter your password'}
              />
              <button
                type="button"
                className="plain"
                aria-label={visible ? 'Hide password' : 'Show password'}
                onClick={() => toggle(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </span>
          </label>
          {mfa && !setup && (
            <label>
              Authenticator or recovery code
              <input
                autoFocus
                name="code"
                autoComplete="one-time-code"
                required
                maxLength="32"
                placeholder="Six-digit code or a recovery code"
              />
            </label>
          )}
          <button disabled={busy} className="primary">
            {busy ? 'Please wait…' : setup ? 'Create admin account' : 'Sign in'} <ArrowRight />
          </button>
        </form>
        <small>Aarti Enterprise &nbsp;·&nbsp; Gujarat Steel Tender Radar</small>
      </section>
    </div>
  )
}
export default function Home() {
  const [data, setData] = useState(null),
    [now, setNow] = useState(0),
    [auth, setAuth] = useState(true),
    [setup, setSetup] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [modal, show] = useState(''),
    [nav, setNav] = useState(false),
    [compact, setCompact] = useState(false),
    [busy, setBusy] = useState(false),
    [activeId, selectId] = useState(''),
    [detail, setDetail] = useState(null),
    [importSource, setImportSource] = useState(''),
    [draft, setDraft] = useState({}),
    [tab, setTab] = useState('Overview'),
    [scope, setScope] = useState(''),
    [filters, filter] = useState({}),
    [search, setSearch] = useState({ term: '', ids: new Set() }),
    [page, setPage] = useState(1),
    [sort, order] = useState(''),
    [calendar, setCalendar] = useState(false)
  const timer = useRef(),
    generation = useRef(0),
    sessionRef = useRef(null)
  const session = data?.user.session
  const api = (path, body) => request(path, body, session)
  // Drop the rendered workspace at the last confirmed server cutoff even if the network vanishes.
  // No document, notification or credential is cached for offline use.
  useEffect(() => {
    if (!session) return
    function check() {
      if (sessionRef.current === session && Date.now() >= data.lockAt) {
        expire()
        toast('Session ended. Sign in again to continue.')
      }
    }
    const alarm = setTimeout(check, Math.max(0, data.lockAt - Date.now()))
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(alarm)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [session, data?.lockAt])
  function toast(v) {
    setNotice(v)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setNotice(''), 4200)
  }
  function expire() {
    generation.current++
    sessionRef.current = null
    setCalendar(false)
    close()
    reset()
    setTab('Overview')
    setNav(false)
    setDetail(null)
    setData(null)
    setSetup(false)
    setAuth(false)
    setNotice('')
  }
  const term = filters.search?.trim() || ''
  useEffect(() => {
    if (!data || !term) {
      setSearch({ term: '', ids: new Set() })
      return
    }
    let valid = true
    const timer = setTimeout(async () => {
      try {
        const result = await api('search', { term })
        if (valid) setSearch({ term, ids: new Set(result.ids) })
      } catch (e) {
        if (valid) setSearch({ term, ids: new Set(), failure: true })
      }
    }, 230)
    return () => {
      valid = false
      clearTimeout(timer)
    }
  }, [term, data])
  const stream = useUpdates({ data, now, setNow, load, api, expire, toast })
  async function load() {
    if (session && sessionRef.current !== session) return
    const requested = Date.now()
    const version = ++generation.current
    try {
      const v = await api('dashboard')
      if (version !== generation.current) return
      if (data && v.user.session !== data.user.session) {
        window.location.reload()
        return
      }
      const lockAt = requested + v.user.validMs
      if (!Number.isFinite(lockAt) || lockAt <= Date.now()) {
        expire()
        return
      }
      sessionRef.current = v.user.session
      setData({ ...v, lockAt, synced: Date.now() })
      setNow(Date.now())
      setError('')
      setAuth(true)
    } catch (e) {
      if (version !== generation.current) return
      if (e.status === 401) {
        expire()
        setSetup(!!e.setup)
      } else setError('Unable to refresh. ' + e.message)
    }
  }
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.has('state') && (params.has('code') || params.has('error'))) {
      window.history.replaceState(null, '', window.location.pathname)
      setTab('Source Health')
      if (params.has('code'))
        submit('google/finish', { state: params.get('state'), code: params.get('code') }).then(load)
      else {
        toast('Google authorization cancelled')
        load()
      }
    } else load()
  }, [])
  useEffect(() => {
    let current = true
    setDetail(null)
    if (activeId)
      api('history/' + activeId)
        .then((result) => {
          if (current) setDetail(result)
        })
        .catch((e) => {
          if (current) {
            toast(e.message)
            close()
          }
        })
    return () => {
      current = false
    }
  }, [activeId])
  async function submit(path, body = {}, success) {
    if (busy) return
    setBusy(true)
    try {
      const result = await api(path, body)
      if (result.message) toast(result.message)
      if (path === 'logout') {
        expire()
        return
      }
      await load()
      if (success) success(result)
    } catch (e) {
      if (e.status === 401 && path !== 'login') expire()
      if (e.status === 409) await load()
      toast(e.message)
      return e
    } finally {
      setBusy(false)
    }
  }
  function close() {
    show('')
    selectId('')
    setImportSource('')
    setDraft({})
  }
  function reset() {
    setScope('')
    filter({})
    setPage(1)
    order('')
  }
  function go(name) {
    setTab(name)
    setNav(false)
    reset()
    setCalendar(name === 'Deadline Calendar')
    close()
    window.scrollTo({ top: 0 })
  }
  function open(l) {
    setNotice('')
    selectId(l.id)
    show('detail')
  }
  function add(s = '') {
    setNotice('')
    setImportSource(s)
    show('new')
  }
  const pop = notice && (
    <div className="toast" role="status" onClick={() => setNotice('')}>
      {notice}
      <X size={14} />
    </div>
  )
  if (!auth)
    return (
      <>
        <Login submit={submit} busy={busy} setup={setup} />
        {pop}
      </>
    )
  if (!data)
    return (
      <div className="loading">
        {error ? (
          <>
            <p>{error}</p>
            <button onClick={load}>Retry</button>
          </>
        ) : (
          <>
            <Brand />
            <span>Loading workspace…</span>
          </>
        )}
      </div>
    )
  const { user, leads, users, sources, reports, worker, cfg } = data
  const viewer = user.role === 'viewer',
    admin = user.role === 'admin'
  const selected = leads.find((l) => l.id === activeId)

  const overview = tab === 'Overview',
    watch = tab === 'Watchlist',
    isList = menu.slice(0, 6).some(([t]) => t === tab)
  const base = leads.filter((l) => {
    if (watch)
      return (
        l.saved ||
        (cfg.wide && !l.local && !['Outside Gujarat', 'Unclear'].includes(l.district) && l.relevant)
      )
    if (tab === 'Confirmed Orders') return l.type === 'order'
    if (tab === 'Public Tenders') return !l.private
    if (tab === 'Private Leads') return l.private && l.type !== 'order'
    return (
      (!['Expired', 'Cancelled'].includes(status(l, now)) ||
        due(l, now) ||
        l.saved ||
        (l.changed && now - Date.parse(l.changed) < 7 * day)) &&
      (l.local || l.district === 'Unclear') &&
      l.relevant &&
      ['enquiry', 'tender', 'indirect'].includes(l.type)
    )
  })
  const set = (k, v) => {
    filter({ ...filters, [k]: v })
    setPage(1)
  }
  const opts = {
    district: unique([...districts, ...base.map((l) => l.district)]),
    product: unique(base.flatMap((l) => l.products)),
    grade: unique(base.flatMap((l) => l.grades)),
    buyer: unique(base.map((l) => l.buyer)).sort(),
    source: sourceList,
    type: Object.entries(types).map(([id, name]) => ({ id, name })),
    status: unique(base.map((l) => status(l, now))),
  }
  const result = base.filter(
    (l) =>
      matchesScope(l, scope, now) &&
      Object.entries(filters).every(
        ([k, v]) =>
          !v ||
          (k === 'search'
            ? !term ||
              (search.term === term && search.ids.has(l.id)) ||
              JSON.stringify(l).toLowerCase().includes(term.toLowerCase())
            : k === 'size'
              ? JSON.stringify(l.items).toLowerCase().includes(v.toLowerCase())
              : k === 'source' && v === 'gmail'
                ? l.via_gmail
                : ['product', 'grade', 'source'].includes(k)
                  ? l[k + 's'].includes(v)
                  : k === 'status'
                    ? status(l, now) === v
                    : l[k] === v),
      ),
  )
  if (sort === 'fit') result.sort((a, b) => rank(b, now) - rank(a, now))
  if (sort === 'soon' || sort === 'late')
    result.sort((a, b) =>
      !a.deadline
        ? 1
        : !b.deadline
          ? -1
          : (sort === 'soon' ? 1 : -1) * (Date.parse(a.deadline) - Date.parse(b.deadline)),
    )
  const total = Math.max(1, Math.ceil(result.length / 10)),
    current = Math.min(total, page)
  const browse = (id) => {
      setImportSource(id)
      show('index')
    },
    importMail = (id) => {
      setImportSource(id)
      show('email')
    }
  const details = { api, browse, importMail, data, submit, busy, close, now, add, open, show, notice }
  const gaps = sources.filter((s) => ['Failed', 'Delayed'].includes(health(s, now)))
  const failures =
    sources.some((s) => ['Failed', 'Delayed'].includes(health(s, now))) ||
    !worker ||
    now - Date.parse(worker) > 240000
  const more = Object.entries(filters).filter(
    ([k, v]) => v && !['district', 'product', 'search'].includes(k),
  ).length
  const title = tab === 'Overview' ? 'Overview' : tab
  const label = {
    Overview: 'Ahmedabad, Vadodara & Gandhinagar',
    'Public Tenders': 'Official material purchases, projects and buyer history',
    'Private Leads': 'Buyer enquiries and unverified prospects',
    'Confirmed Orders': 'Purchase orders and written acceptances',
    'Action queue': 'Assignments, reminders and upcoming deadlines · IST',
    Watchlist: cfg.wide ? 'Saved records and wider Gujarat matches' : 'Your saved opportunities',
    Reports: 'Report archive and scheduled delivery · IST',
    'Deadline Calendar': 'Submission cutoffs, required dates and follow-ups · IST',
    'Source Health': 'Access, coverage and last successful checks',
    Settings: 'Team access, matching rules and reporting preferences',
  }[tab]
  return (
    <div className={'app ' + (nav ? 'nav-open ' : '') + (compact ? 'compact' : '')}>
      {nav && <div className="shade" onClick={() => setNav(false)} />}
      <aside>
        <Brand />
        <nav>
          {menu.map(([name, I], i) =>
            viewer && [2, 3, 6, 8, 9].includes(i) ? null : (
              <div key={name}>
                {[0, 5].includes(i) && <div className="navLabel">{i === 0 ? 'Workspace' : 'Tools'}</div>}
                <button className={tab === name ? 'active' : ''} onClick={() => go(name)} title={name}>
                  <I />
                  <span>{name}</span>
                  {name === 'Source Health' && <i className={failures ? 'down' : 'ok'} />}
                </button>
              </div>
            ),
          )}
        </nav>
        <div className="space">
          <Mill />
        </div>
        <button className="account" onClick={() => show('account')}>
          <b>
            {user.name
              .split(' ')
              .slice(0, 2)
              .map((s) => s[0])
              .join('')}
          </b>
          <div>
            {user.name}
            <small>{{ admin: 'Administrator', staff: 'Staff', viewer: 'Viewer' }[user.role]}</small>
          </div>
          <ChevronsUpDown size={16} />
        </button>
      </aside>
      <main>
        <header className="top">
          <div className="row">
            <button
              aria-label="Toggle navigation"
              className="plain toggle"
              onClick={() => (window.innerWidth <= 960 ? setNav(!nav) : setCompact(!compact))}
            >
              <PanelLeft />
            </button>
            <div className="divider" />
            <strong>Gujarat Steel Tender Radar</strong>
          </div>
          <div className="row right">
            <ConnectionBadge stream={stream} error={error} show={show} />
            <span className="date">
              <CalendarDays size={16} />
              {fmt(now, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
            <div className="divider" />
            <button className="plain bell" aria-label="Notifications" onClick={() => show('notifications')}>
              <Bell size={20} />
              {!!stream.unread.length && (
                <span className="unreadCount">
                  {stream.unread.length > 99 ? '99+' : stream.unread.length}
                </span>
              )}
            </button>
          </div>
        </header>
        <div className="content">
          {(error || stream.state === 'Offline') && (
            <div className="offlineBanner" role="alert">
              <AlertTriangle size={17} />
              <span>
                Connection lost. Showing records from {fmt(data.synced)} IST. Changes need a connection.
              </span>
              <button onClick={load}>Try again</button>
            </div>
          )}
          <div className="pageTitle between">
            <div>
              <div className="row">
                <h1>{title}</h1>
              </div>
              <p>
                {overview && <MapPin size={15} />}
                {label}
              </p>
            </div>
            <div className="row">
              {!viewer && (isList || tab === 'Source Health') && (
                <button disabled={busy} onClick={() => submit('refresh')}>
                  <RefreshCw className={busy ? 'spin' : ''} />
                  Refresh now
                </button>
              )}
              {!viewer && tab === 'Private Leads' && (
                <button onClick={() => importMail('inbox')}>
                  <Mail />
                  Import email
                </button>
              )}
              {!viewer && isList && (
                <button className="primary" onClick={() => add(tab === 'Public Tenders' ? 'nprocure' : '')}>
                  <Plus />
                  Add lead
                </button>
              )}
            </div>
          </div>
          {(error || failures) && (
            <button className="warning" onClick={() => go('Source Health')}>
              <AlertTriangle />
              {error ||
                (gaps.length
                  ? 'Partial coverage · ' +
                    gaps.map((s) => src(s.id).name + ' (' + health(s, now) + ')').join(', ')
                  : 'Worker overdue · Check Source Health')}
            </button>
          )}
          {overview && (
            <Metrics
              sources={sources}
              list={base}
              n={now}
              filter={scope}
              choose={(s) => {
                reset()
                setScope(s === scope ? '' : s)
              }}
            />
          )}
          {overview && !base.length && (
            <Coverage data={data} now={now} go={go} browse={browse} importMail={importMail} />
          )}
          {isList && (
            <section className="board">
              <div className="tabs between">
                <div className="tabrow">
                  {scopes.map((s, i) => {
                    const val = i ? s : ''
                    return (
                      <button
                        key={s}
                        className={scope === val ? 'chosen' : ''}
                        onClick={() => {
                          setScope(val)
                          setPage(1)
                        }}
                      >
                        {i === 4 && <Bookmark size={15} />}
                        {i === 0 && !overview ? 'All records' : s}
                        {(i === 0 || i === 1) && (
                          <em>{base.filter((l) => matchesScope(l, val, now)).length}</em>
                        )}
                      </button>
                    )
                  })}
                </div>
                <div className="switch">
                  <button
                    aria-label="List view"
                    onClick={() => setCalendar(false)}
                    className={!calendar ? 'on' : ''}
                  >
                    <List />
                  </button>
                  <button
                    aria-label="Calendar view"
                    onClick={() => setCalendar(true)}
                    className={calendar ? 'on' : ''}
                  >
                    <CalendarDays />
                  </button>
                </div>
              </div>
              <div className="tools">
                <label className="search">
                  <Search />
                  <input
                    placeholder="Search opportunities..."
                    aria-label="Search opportunities"
                    type="search"
                    maxLength={200}
                    value={filters.search || ''}
                    onChange={(e) => set('search', e.target.value)}
                  />
                </label>
                <Select
                  options={opts.district}
                  placeholder="All districts"
                  value={filters.district || ''}
                  onChange={(v) => set('district', v)}
                />
                <Select
                  options={opts.product}
                  placeholder="All products"
                  value={filters.product || ''}
                  onChange={(v) => set('product', v)}
                />
                <button className={more ? 'accent' : ''} onClick={() => show('filters')}>
                  <SlidersHorizontal />
                  Filters{more ? ' (' + more + ')' : ''}
                </button>
                <button className="export" onClick={() => csv(result, now)} disabled={!result.length}>
                  <Download />
                  Export CSV
                </button>
              </div>
              {(more > 0 || (scope && !scopes.includes(scope)) || sort === 'fit') && (
                <div className="chips">
                  {scope && !scopes.includes(scope) && <span>{scope}</span>}
                  {sort === 'fit' && <span>Best match</span>}
                  {Object.entries(filters).map(([k, v]) =>
                    v && !['search', 'district', 'product'].includes(k) ? (
                      <span key={k}>
                        {k} · {types[v] || src(v)?.name || v}
                      </span>
                    ) : null,
                  )}
                  <button onClick={reset} className="plain">
                    Reset
                  </button>
                </div>
              )}
              {term && search.term !== term && (
                <small className="searchNote" role="status">
                  Searching the source text…
                </small>
              )}
              {term && search.term === term && search.failure && (
                <p className="searchNote" role="alert">
                  Source search unavailable. Showing matches from the dashboard fields only.
                </p>
              )}
              {calendar ? (
                <Calendar records={result} open={open} now={now} />
              ) : !result.length ? (
                overview && !base.length ? (
                  <Empty
                    title="No current matches recorded"
                    hint="Review the checked notices above or import an enquiry. Unchecked sources have unknown demand."
                  />
                ) : (
                  <Empty />
                )
              ) : (
                <>
                  <div className="tablewrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Opportunity / Buyer</th>
                          <th>Source</th>
                          <th>Delivery</th>
                          <th>Quantity</th>
                          <th>
                            <button
                              className="plain"
                              onClick={() => order(sort === 'soon' ? 'late' : sort === 'late' ? '' : 'soon')}
                            >
                              Deadline{' '}
                              {sort === 'soon' ? (
                                <ChevronUp />
                              ) : sort === 'late' ? (
                                <ChevronDown />
                              ) : (
                                <ArrowUpDown />
                              )}
                            </button>
                          </th>
                          <th>Status</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.slice((current - 1) * 10, current * 10).map((l) => (
                          <tr key={l.id} onClick={() => open(l)}>
                            <td>
                              <div className="product">
                                <Steel kind={l.items[0]?.product || l.products[0]} />
                                <div className="lines">
                                  <button className="plain name" title={l.title}>
                                    {l.title}
                                  </button>
                                  <small>{l.buyer}</small>
                                  {l.type !== 'enquiry' && l.type !== 'tender' && (
                                    <small>{types[l.type]}</small>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td>
                              <div className="lines">
                                <Source id={l.source} />
                                <small>
                                  {l.sources.length > 1
                                    ? '+' + (l.sources.length - 1) + ' sources'
                                    : l.private
                                      ? 'Private'
                                      : 'Public'}
                                </small>
                              </div>
                            </td>
                            <td>
                              <div className="lines">
                                <b>{l.district}</b>
                                <small>{l.delivery?.split(',')[0] || 'Needs review'}</small>
                              </div>
                            </td>
                            <td>
                              {quantity(l.items[0]) === '—' ? (
                                <span className="muted">{l.private ? 'Not shared' : 'Unpublished'}</span>
                              ) : (
                                <b>{quantity(l.items[0])}</b>
                              )}
                              {l.items.length > 1 && <small>+{l.items.length - 1} items</small>}
                            </td>
                            <td>{cutoff(l, now)}</td>
                            <td>
                              <Pill value={status(l, now)} />
                              {l.stale ? (
                                <small className="urgent">Stale</small>
                              ) : (
                                l.change && <small>{l.change}</small>
                              )}
                            </td>
                            <td>
                              <button
                                aria-label={l.saved ? 'Unsave' : 'Save'}
                                disabled={viewer || busy}
                                className={'plain save ' + (l.saved ? 'saved' : '')}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  submit('update/' + l.id, { saved: !l.saved, version: l.version })
                                }}
                              >
                                <Bookmark fill={l.saved ? 'currentColor' : 'none'} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="pager between">
                    <small>
                      Showing {(current - 1) * 10 + 1}–{Math.min(current * 10, result.length)} of{' '}
                      {result.length}
                    </small>
                    <div className="row">
                      <button
                        aria-label="Previous page"
                        disabled={current === 1}
                        onClick={() => setPage(current - 1)}
                      >
                        <ChevronLeft />
                      </button>
                      {current} / {total}
                      <button
                        aria-label="Next page"
                        disabled={current === total}
                        onClick={() => setPage(current + 1)}
                      >
                        <ChevronRight />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}
          {((overview && !!base.length) || tab === 'Public Tenders') && (
            <Coverage data={data} now={now} go={go} browse={browse} importMail={importMail} />
          )}
          {tab === 'Action queue' && !viewer && <Tasks {...details} />}
          {tab === 'Reports' && <Reports {...details} />}
          {tab === 'Settings' && <Preferences {...details} />}
          {tab === 'Source Health' && <Sources {...details} />}
          <footer>
            All times IST · Partial coverage · Verify notices before acting{' '}
            <button className="plain" onClick={() => go('Source Health')}>
              Source health
            </button>
          </footer>
        </div>
      </main>
      {modal === 'email' && <MailImport api={api} load={load} close={close} source={importSource} />}
      {modal === 'index' && (
        <NoticeBrowser
          id={importSource}
          api={api}
          viewer={viewer}
          close={close}
          review={(r) => {
            setDraft(r)
            show('new')
          }}
        />
      )}
      {modal === 'new' && (
        <NewLead {...details} initial={draft} source={importSource} order={tab === 'Confirmed Orders'} />
      )}
      {modal === 'detail' &&
        selected &&
        (detail?.lead?.id === selected.id ? (
          <Detail {...details} lead={detail.lead} latestVersion={selected.version} history={detail} />
        ) : (
          <Dialog title="Loading record" close={close}>
            <div className="pad">Retrieving source evidence…</div>
          </Dialog>
        ))}
      {modal === 'filters' && (
        <Dialog title="Filter opportunities" close={close}>
          <div className="pad">
            <div className="grid">
              {Object.entries(opts).map(([k, list]) => (
                <Select
                  key={k}
                  label={k[0].toUpperCase() + k.slice(1)}
                  placeholder="All"
                  options={list}
                  value={filters[k] || ''}
                  onChange={(v) => set(k, v)}
                />
              ))}
              <label>
                Size
                <input
                  placeholder="e.g. 50 NB"
                  value={filters.size || ''}
                  onChange={(e) => set('size', e.target.value)}
                />
              </label>
              <Select
                label="Sort by"
                options={[
                  { id: '', name: 'Newest first' },
                  { id: 'fit', name: 'Best match' },
                  { id: 'soon', name: 'Earliest deadline' },
                  { id: 'late', name: 'Latest deadline' },
                ]}
                value={sort}
                onChange={order}
              />
            </div>
            <div className="actions">
              <button onClick={reset}>Reset</button>
              <button className="primary" onClick={close}>
                Show {result.length} records
              </button>
            </div>
            <SaveViews
              views={data.views || []}
              active={{ tab, filters, scope, sort, calendar }}
              submit={submit}
              busy={busy}
              notice={notice}
              apply={(v) => {
                go(v.tab)
                filter(v.filters)
                setScope(v.scope)
                order(v.sort)
                setCalendar(v.calendar)
              }}
            />
          </div>
        </Dialog>
      )}
      {modal === 'connection' && (
        <ConnectionDialog {...details} go={go} error={error} load={load} stream={stream} />
      )}
      {modal === 'notifications' && <AlertsDialog {...details} go={go} stream={stream} />}
      {modal === 'account' && <Account {...details} api={api} load={load} user={user} go={go} />}
      {pop}
    </div>
  )
}
