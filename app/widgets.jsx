'use client'
import { CalendarExport } from './Personal'
import { useEffect, useRef, useState } from 'react'
import { X, ChevronDown, ChevronLeft, ChevronRight, Inbox, ArrowUpRight } from 'lucide-react'
import { fmt, istDay, day, src, status, quantity, types, nextStep } from '../lib/core.mjs'
export function Dialog({ title, children, close, wide = false }) {
  const ref = useRef()
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialogBox">
        <div className="dialogTitle">
          <h2>{title}</h2>
          <button aria-label="Close" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Select({ label, options, value, onChange, placeholder, children, ...props }) {
  const field = (
    <div className="select">
      {children}
      <select
        aria-label={label || placeholder}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        {...props}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.id ?? o} value={o.id ?? o}>
            {o.name ?? o}
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </div>
  )
  return label ? (
    <label>
      {label}
      {field}
    </label>
  ) : (
    field
  )
}
export const Empty = ({
  title = 'No matching records',
  hint = 'Try changing the filters or importing a new record.',
}) => (
  <div className="empty">
    <Inbox size={30} />
    <h3>{title}</h3>
    <p>{hint}</p>
  </div>
)
export function Pill({ value }) {
  return <span className={'pill ' + (value || '').toLowerCase().replaceAll(' ', '-')}>{value}</span>
}
export function Out({ href, children }) {
  return /^https?:\/\//.test(href) ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children || 'Source'} <ArrowUpRight size={14} />
    </a>
  ) : (
    children
  )
}
export function Calendar({ records, open, now }) {
  const [offset, move] = useState(0)
  const t = new Date(istDay(now))
  t.setUTCDate(1)
  t.setUTCMonth(t.getUTCMonth() + offset)
  const start = +t - ((t.getUTCDay() + 6) % 7) * day
  return (
    <div className="calendar">
      <div className="between">
        <h3>{fmt(t, { month: 'long', year: 'numeric' })}</h3>
        <div className="row">
          <button aria-label="Previous month" onClick={() => move(offset - 1)}>
            <ChevronLeft />
          </button>
          <button onClick={() => move(0)}>Today</button>
          <button aria-label="Next month" onClick={() => move(offset + 1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="month">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <b key={d}>{d}</b>
        ))}
        {Array.from({ length: 42 }, (_, i) => {
          const d = new Date(start + i * day),
            key = istDay(d)
          return (
            <div
              key={i}
              className={key === istDay(now) ? 'today' : d.getUTCMonth() === t.getUTCMonth() ? '' : 'dim'}
            >
              {d.getUTCDate()}
              {records.flatMap((l) =>
                [
                  [l.deadline ? istDay(l.deadline) : l.deadlineDate, 'Deadline'],
                  [l.reminder && istDay(l.reminder), 'Follow-up'],
                ].map(([date, type]) =>
                  date === key ? (
                    <button
                      className={'event ' + type}
                      key={l.id + type}
                      onClick={() => open(l)}
                      title={type + ' · ' + l.title}
                    >
                      {type === 'Follow-up' ? '↗ ' : ''}
                      {l.title}
                    </button>
                  ) : null,
                ),
              )}
            </div>
          )
        })}
      </div>
      <small>IST · Blue indicates deadlines, orange indicates follow-ups</small>
      <CalendarExport records={records} now={now} />
    </div>
  )
}
export function csv(records, n) {
  const values = [
    [
      'Workspace',
      'Type',
      'Title',
      'Buyer',
      'District',
      'Delivery',
      'PIN',
      'Source',
      'URL',
      'Reference',
      'Status',
      'Published state',
      'Deadline (IST)',
      'Product',
      'Grade',
      'Size',
      'Quantity',
      'Evidence',
      'Owner',
      'Next action',
      'Follow up',
      'Stale',
    ],
    ...records.flatMap((l) =>
      l.items.map((i) => [
        'Aarti',
        types[l.type],
        l.title,
        l.buyer,
        l.district,
        l.delivery,
        l.pin,
        l.sources.map((s) => src(s).name).join(' / '),
        l.url,
        l.reference,
        status(l, n),
        l.state,
        l.deadline ? fmt(l.deadline) : l.deadlineDate,
        i.product,
        i.grade,
        i.dimensions,
        quantity(i),
        i.evidence,
        l.owner,
        nextStep(l, n),
        fmt(l.reminder),
        l.stale,
      ]),
    ),
  ]
  const data = values
    .map((row) =>
      row
        .map(
          (s) =>
            '"' +
            String(s ?? '')
              .replace(/^(\s*[=+@\-\t\r])/, "'$1")
              .replaceAll('"', '""') +
            '"',
        )
        .join(','),
    )
    .join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff', data], { type: 'text/csv' }))
  a.download = 'radar-' + istDay(n) + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
