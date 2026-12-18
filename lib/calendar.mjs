import { istDay, status } from './core.mjs'
const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
// A private snapshot, no attendees, addresses, contacts, URLs or imported free text.
// UTC avoids local daylight-saving assumptions when opened outside India.
export function calendarFile(records, now) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Aarti Enterprise//Gujarat Steel Tender Radar//EN',
    'CALSCALE:GREGORIAN',
  ]
  let count = 0
  for (const lead of records) {
    if (
      !/^[a-f0-9-]{36}$/i.test(lead.id) ||
      lead.locked ||
      ['award', 'prospect'].includes(lead.type) ||
      ['Cancelled', 'Expired', 'Lost', 'Won', 'Skipped'].includes(status(lead, now))
    )
      continue
    for (const [kind, when] of [
      ['cutoff', lead.deadline || lead.deadlineDate],
      ['reminder', lead.reminder],
    ]) {
      if (!when || !Number.isFinite(Date.parse(when))) continue
      const dateOnly = /^\d{4}-\d\d-\d\d$/.test(when)
      if (dateOnly ? when < istDay(now) : Date.parse(when) < now) continue
      const label = kind === 'reminder' ? 'Follow-up' : lead.private ? 'Required by' : 'Submission cutoff'
      const grade = lead.grades?.find((g) => /^\d{3,4}L?$/.test(g)) || ''
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + lead.id + '-' + kind + '@radar.aarti',
        'DTSTAMP:' + stamp(now),
        dateOnly ? 'DTSTART;VALUE=DATE:' + when.replaceAll('-', '') : 'DTSTART:' + stamp(when),
        'SUMMARY:Aarti ' + label + ' ' + grade + ' [' + lead.id.slice(0, 8) + ']',
        'CLASS:PRIVATE',
        'TRANSP:TRANSPARENT',
        'SEQUENCE:' + (Number.isInteger(lead.version) ? lead.version : 1),
        'STATUS:' +
          (lead.stale || dateOnly || lead.flags.length || lead.state === 'Unverified'
            ? 'TENTATIVE'
            : 'CONFIRMED'),
        'END:VEVENT',
      )
      count++
    }
  }
  return { count, content: [...lines, 'END:VCALENDAR', ''].join('\r\n') }
}
