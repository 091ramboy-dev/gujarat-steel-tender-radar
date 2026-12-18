'use client'
import { useState } from 'react'
import { BookmarkPlus, Trash2, Check, CalendarPlus } from 'lucide-react'
import { calendarFile } from '../lib/calendar.mjs'
import { istDay } from '../lib/core.mjs'
export function SaveViews({ views, active, apply, submit, busy, notice }) {
  const [label, set] = useState('')
  return (
    <div className="stack personal">
      <div className="between">
        <h3>
          <BookmarkPlus size={17} /> My saved views
        </h3>
        <small>{views.length} / 20</small>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          submit('views', { ...active, name: label }, () => set(''))
        }}
      >
        <input
          aria-label="View name"
          maxLength={60}
          value={label}
          placeholder="Name these filters"
          onChange={(e) => set(e.target.value)}
          required
        />
        <button type="submit" disabled={busy || !label.trim()}>
          <Check /> Save view
        </button>
      </form>
      {notice && <small role="status">{notice}</small>}
      {views.map((v) => (
        <div key={v.id} className="between">
          <button className="plain viewName" onClick={() => apply(v)}>
            {v.name} <small>{v.tab}</small>
          </button>
          <button
            className="icon"
            aria-label={'Remove view ' + v.name}
            disabled={busy}
            onClick={() => {
              if (window.confirm('Remove this saved view?')) submit('views/' + v.id)
            }}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
    </div>
  )
}
export function CalendarExport({ records, now }) {
  const { content, count } = calendarFile(records, now)
  const save = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }))
    a.download = 'aarti-deadlines-' + istDay(now) + '.ics'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  return (
    <div className="ical between">
      <small>
        Upcoming dates in these filters. The file omits buyer details and won’t update after download.
      </small>
      <button disabled={!count} onClick={save}>
        <CalendarPlus /> Export calendar ({count})
      </button>
    </div>
  )
}
