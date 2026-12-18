'use client'
import { useState } from 'react'
import { FileDown, Upload, Plus, RefreshCw, Check, Mail, Settings, FileText } from 'lucide-react'
import { Dialog, Empty, Pill, Select, Out } from './widgets'
import { CheckHistory } from './Live'
import { GoogleSetup } from './Connections'
import { Source } from './Art'
import {
  age,
  health,
  fmt,
  fields,
  lineFields,
  nextStep,
  sourceList,
  src,
  types,
  workflows,
  quantity,
  istTime,
  istDay,
  instant,
  split,
  status,
} from '../lib/core.mjs'
const choices = (o) => Object.entries(o).map(([id, name]) => ({ id, name }))
const form = (e) => {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget))
}
const local = (v) => (v ? istDay(v) + 'T' + istTime(v) : '')
const FileLink = ({ path, title = 'Download PDF' }) => (
  <a className="button" href={'/api/' + path} download>
    <FileDown />
    {title}
  </a>
)
function Inputs({ fields, values = {}, prefix = '' }) {
  return Object.entries(fields).map(([k, name]) => (
    <label key={k}>
      {name}
      <input name={prefix + k} defaultValue={values[k] || ''} />
    </label>
  ))
}
export function NewLead({ source, order, close, submit, busy, initial = {}, data, notice }) {
  const [s, set] = useState(source || initial.source || 'call'),
    [type, choose] = useState(
      order ? 'order' : initial.type || ((src(source)?.private ?? true) ? 'enquiry' : 'tender'),
    ),
    [bulk, mode] = useState(false),
    [locked, lock] = useState(false),
    [count, lines] = useState(initial.items?.length || 1)
  const priv = src(s).private
  const options = choices(types).filter((x) =>
    (priv
      ? ['enquiry', 'order', 'prospect', 'indirect']
      : ['tender', 'award', 'indirect', 'prospect']
    ).includes(x.id),
  )
  async function save(e) {
    const v = form(e),
      f = v.attachment
    if (f?.size > 8000000) {
      e.target.elements.attachment.setCustomValidity('Maximum size is 8 MB')
      e.target.reportValidity()
      return
    }
    const record = { ...initial, ...v, source: s, type, locked, verified: v.verified === 'on' }
    delete record.attachment
    for (const key of ['confirmed', 'deadline', 'received', 'deadlineDate'])
      if (record[key] == null) delete record[key]
    if (record.confirmed && record.confirmed.includes('T')) record.confirmed = istDay(record.confirmed)
    if (!record.sourceId && priv && !bulk && !f?.size) record.sourceId = crypto.randomUUID()
    if (!priv && record.revision === 'Award') record.type = 'award'
    if (!priv) delete record.channel
    if (v.confirmed) record.confirmed = v.confirmed
    record.items = Array.from({ length: count }, (_, i) =>
      Object.fromEntries(
        Object.keys(lineFields)
          .map((k) => [k, v['l' + i + k]])
          .filter(([, x]) => x),
      ),
    ).filter((i) => Object.keys(i).length)
    record.terms = Object.fromEntries(
      Object.keys(fields)
        .map((k) => [k, v['t' + k]])
        .filter(([, x]) => x),
    )
    record.evidence = Object.fromEntries(
      Object.entries(v)
        .filter(([k, x]) => k.startsWith('ev.') && x)
        .map(([k, x]) => [k.slice(3), x]),
    )
    record.links =
      v.links
        ?.split('\n')
        .map((x) => x.trim())
        .filter(Boolean) || []
    const payload = { record, bulk }
    if (initial.id && initial.version) payload.editing = { id: initial.id, version: initial.version }
    if (f?.size) {
      payload.name = f.name
      payload.data = await new Promise((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(r.result.split(',')[1])
        r.onerror = reject
        r.readAsDataURL(f)
      })
    }
    submit('import', payload, close)
  }
  return (
    <Dialog
      title={initial.source ? 'Update source record' : bulk ? 'Import records' : 'Add lead'}
      close={close}
      wide
    >
      <form className="pad stack" onSubmit={save}>
        {!initial.source && (
          <div className="row">
            <button type="button" className={!bulk ? 'accent' : ''} onClick={() => mode(false)}>
              Single record
            </button>
            <button type="button" className={bulk ? 'accent' : ''} onClick={() => mode(true)}>
              <Upload />
              CSV import
            </button>
          </div>
        )}

        <div className="grid">
          <Select
            label="Source"
            options={sourceList.filter((s) => s.id !== 'gmail')}
            value={s}
            disabled={!!initial.source}
            onChange={(id) => {
              set(id)
              choose(src(id).private ? 'enquiry' : 'tender')
              lock(false)
            }}
          />
          {!bulk && <Select label="Classification" options={options} value={type} onChange={choose} />}
        </div>
        {bulk ? (
          <>
            <p>
              Use one request per row. For received enquiries, set channel to Direct and include the original
              request. Use a unique sourceId for each request.
            </p>
            <a download href="/import-template.csv">
              Download CSV template
            </a>
          </>
        ) : (
          <>
            {priv && (
              <div className="grid">
                <Select
                  label="Evidence of request"
                  name="channel"
                  defaultValue={initial.channel || 'Direct'}
                  options={['Direct', 'BuyLead', 'Listing', 'Unknown']}
                />
                {s === 'indiamart' && (
                  <label className="check">
                    <input type="checkbox" checked={locked} onChange={(e) => lock(e.target.checked)} /> Locked
                    lead
                  </label>
                )}
              </div>
            )}
            <label>
              Source record ID
              <input
                name="sourceId"
                required={locked}
                defaultValue={initial.sourceId}
                placeholder="Stable ID for duplicate detection"
              />
            </label>
            {locked ? (
              <p>Only the marketplace ID is retained. Do not enter contact details.</p>
            ) : (
              <>
                <label>
                  Opportunity title
                  <input
                    name="title"
                    required
                    defaultValue={initial.title}
                    placeholder="e.g. SS 304 sheet, 2 mm"
                  />
                </label>
                <div className="grid">
                  <label>
                    Buyer / company
                    <input required name="buyer" defaultValue={initial.buyer} />
                  </label>
                  <label>
                    Reference / PO number
                    <input name="reference" required={type === 'order'} defaultValue={initial.reference} />
                  </label>
                  <label>
                    Delivery / project address
                    <input name="delivery" defaultValue={initial.delivery} placeholder="Area, district" />
                  </label>
                  <label>
                    Delivery PIN
                    <input name="pin" pattern="[1-9][0-9]{5}" defaultValue={initial.pin} />
                  </label>
                  <label>
                    Buyer address
                    <input name="buyerAddress" defaultValue={initial.buyerAddress} />
                  </label>
                  <label>
                    Authorized contact
                    <input name="contact" defaultValue={initial.contact} />
                  </label>
                  <Select
                    name="state"
                    label="Source status"
                    defaultValue={initial.state || 'Unverified'}
                    options={['Unverified', 'Open', 'Closed', 'Cancelled']}
                  />
                  <label>
                    {priv ? 'Required by' : 'Submission cutoff'} · IST
                    <input type="datetime-local" name="deadline" defaultValue={local(initial.deadline)} />
                  </label>
                  {priv ? (
                    <label>
                      Received · IST
                      <input
                        type="datetime-local"
                        name="received"
                        defaultValue={local(initial.source ? initial.received : Date.now())}
                      />
                    </label>
                  ) : (
                    <label>
                      Date only if time unknown
                      <input type="date" name="deadlineDate" defaultValue={initial.deadlineDate} />
                    </label>
                  )}
                  <Select
                    name="revision"
                    label="Version"
                    defaultValue={initial.source ? 'Correction' : 'Original'}
                    options={[
                      'Original',
                      'Corrigendum',
                      'Extension',
                      'Cancellation',
                      'Retender',
                      'Award',
                      'Correction',
                    ]}
                  />
                  {type === 'order' && (
                    <>
                      <label>
                        Confirmation date
                        <input
                          name="confirmed"
                          type="date"
                          required
                          defaultValue={initial.confirmed ? istDay(initial.confirmed) : ''}
                        />
                      </label>
                      <label>
                        PO / acceptance evidence
                        <input
                          name="proof"
                          required
                          defaultValue={initial.proof}
                          placeholder="Document URL or record locator"
                        />
                      </label>
                    </>
                  )}
                </div>
                <label>
                  Original {priv ? 'enquiry' : 'notice text'}
                  <textarea
                    name="original"
                    rows="3"
                    defaultValue={initial.original}
                    placeholder="Keep original wording. Missing specifications may stay blank."
                  />
                </label>
                <label>
                  Source URL
                  <input type="url" name="url" defaultValue={initial.url} />
                </label>
                <details>
                  <summary>Line items and specifications</summary>
                  {Array.from({ length: count }, (_, i) => (
                    <div key={i}>
                      <h4>Line {i + 1}</h4>
                      <div className="grid">
                        <Inputs fields={lineFields} values={initial.items?.[i]} prefix={'l' + i} />
                      </div>
                    </div>
                  ))}
                  <button type="button" onClick={() => lines(count + 1)}>
                    <Plus />
                    Add another line
                  </button>
                </details>
                <details>
                  <summary>Terms, eligibility and contacts</summary>
                  <div className="grid">
                    <Inputs fields={fields} values={initial.terms} prefix="t" />
                  </div>
                </details>
                <details>
                  <summary>Field evidence and document links</summary>
                  <label>
                    Document URLs · one per line
                    <textarea name="links" defaultValue={initial.links?.join('\n')} />
                  </label>
                  <div className="grid">
                    <Inputs
                      fields={{
                        title: 'Title page / record',
                        delivery: 'Delivery evidence',
                        deadline: 'Cutoff evidence',
                        buyer: 'Buyer evidence',
                        state: 'Status evidence',
                        ...fields,
                      }}
                      values={initial.evidence}
                      prefix="ev."
                    />
                  </div>
                </details>
                <label className="check">
                  <input name="verified" type="checkbox" />I verified this version against the source evidence
                </label>
              </>
            )}
          </>
        )}
        {!locked && (
          <label>
            {bulk ? 'CSV file' : 'Attach BOQ, notice or business email'}
            <input
              type="file"
              name="attachment"
              required={bulk}
              accept={bulk ? '.csv' : '.pdf,.xls,.xlsx,.txt,.csv'}
              onChange={(e) => e.target.setCustomValidity('')}
            />
            <small>Up to 8 MB · 40 PDF pages · Import only authorized material</small>
          </label>
        )}
        {notice && (
          <div role="alert" className="callout">
            {notice}
          </div>
        )}
        <div className="actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Processing…' : bulk ? 'Import CSV' : 'Save record'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
function Values({ items, values, evidence, missing }) {
  return (
    <dl>
      {Object.entries(items).map(([k, t]) => (
        <div key={k}>
          <dt>{t}</dt>
          <dd className={values[k] ? '' : 'muted'}>
            {values[k] || missing}
            {evidence?.[k] && <small>{evidence[k]}</small>}
          </dd>
        </div>
      ))}
    </dl>
  )
}
export function Detail(props) {
  const { lead: l, history, close, data, submit, busy, now } = props
  const [editing, edit] = useState(false),
    [original] = useState(l)
  const stale = original.version !== props.latestVersion
  if (editing)
    return (
      <NewLead
        {...props}
        initial={{
          ...original,
          sourceId: l.sourceId || history?.revisions.find((r) => r.source === l.source)?.external,
          original: history?.revisions.find((r) => r.source === l.source)?.data.original,
          pages: history?.revisions.find((r) => r.source === l.source)?.data.pages,
        }}
        close={() => edit(false)}
        submit={(p, b) => submit(p, b, close)}
      />
    )
  const missing = l.private ? 'Not shared' : 'Not published'
  const can = data.user.role !== 'viewer'
  return (
    <Dialog title={l.title} close={close} wide>
      <div className="pad stack">
        {stale && (
          <div className="callout" role="alert">
            This lead changed while you were viewing it. Reopen the record for the latest details before
            editing.
          </div>
        )}
        <div className="between">
          <div>
            <h3>{l.buyer}</h3>
            <p>
              {types[l.type]} · {l.private ? l.channel + ' · ' : ''}
              {l.reference || l.sourceId || missing} · Radar ID {l.id.slice(0, 8)}
            </p>
          </div>
          <Pill value={status(l, now)} />
        </div>
        <div className="callout">
          <b>Next action</b>
          <p>{nextStep(l, now)}</p>
          {l.flags.length > 0 && <strong>Needs review · {l.flags.join(' · ')}</strong>}
          {l.stale && <strong>Stale · Latest check failed or is overdue</strong>}
        </div>
        <div className="row wrap">
          <FileLink path={'pdf/' + l.id} />
          {l.url && <Out href={l.url}>Original listing</Out>}
          {can && !l.locked && (
            <button disabled={!history || stale} onClick={() => edit(true)}>
              Update record
            </button>
          )}
        </div>
        <small>
          Matched on {l.reasons.join(' · ') || 'manual entry'} {l.local ? '' : ' · Outside local count'}
        </small>
        <Values
          missing={missing}
          items={{
            state: 'Source status',
            deadline: l.private ? 'Required by · IST' : 'Cutoff · IST',
            buyerAddress: 'Buyer address',
            delivery: 'Delivery address',
            pin: 'Delivery PIN',
            contact: 'Contact route',
            received: 'Received · IST',
            confirmed: 'Confirmed · IST',
          }}
          values={{
            ...l,
            deadline: l.deadline ? fmt(l.deadline) : l.deadlineDate,
            received: l.received && fmt(l.received),
            confirmed: l.confirmed && fmt(l.confirmed),
          }}
          evidence={l.evidence}
        />
        {l.proof && <Out href={l.proof}>{l.proof}</Out>}
        <h3>Line items</h3>
        {l.items.map((i, k) => (
          <details key={k}>
            <summary>
              {i.grade || i.material} {i.product || 'Line ' + (k + 1)} · {i.dimensions} · {quantity(i)}
            </summary>
            <Values items={lineFields} values={i} missing={missing} />
          </details>
        ))}
        <details>
          <summary>Terms and eligibility</summary>
          <Values items={fields} values={l.terms} evidence={l.evidence} missing={missing} />
        </details>
        <h3>Sources and change history</h3>
        {history?.revisions.map((r, j) => (
          <details key={r.id} open={j === 0}>
            <summary>
              {src(r.source).name} · {r.kind} · {fmt(r.at)}
            </summary>
            <div className="stack">
              <p>
                {r.data.title} · {r.data.buyer} · {r.data.state} ·{' '}
                {r.data.deadline ? fmt(r.data.deadline) : r.data.deadlineDate || missing}
              </p>
              <small>
                Source record · {r.external} {r.actor && ' · ' + r.actor}
              </small>
              <div className="row wrap">
                {r.data.url && <Out href={r.data.url}>Source</Out>}
                {r.data.links.map((url, k) => (
                  <Out key={k} href={url}>
                    Document {k + 1}
                  </Out>
                ))}
                {r.filename && <FileLink title={r.filename} path={'document/' + r.id} />}
              </div>
              <pre>{r.data.original || missing}</pre>
              {r.data.pages.map((p, k) => (
                <details key={k}>
                  <summary>
                    {p.label}
                    {p.ocr ? ' · OCR needs review' : ''}
                  </summary>
                  <pre>{p.text}</pre>
                </details>
              ))}
              <details>
                <summary>All field values and evidence</summary>
                <pre>{JSON.stringify({ ...r.data, pages: undefined }, null, 2)}</pre>
              </details>
            </div>
          </details>
        ))}
        {can && (
          <form
            className="stack"
            onSubmit={(e) => {
              const v = form(e)
              submit(
                'update/' + l.id,
                { ...v, version: original.version, reminder: instant(v.reminder) },
                close,
              )
            }}
          >
            <h3>Follow-up</h3>
            <div className="grid">
              <Select
                name="stage"
                label="Workflow"
                defaultValue={l.stage}
                placeholder="Unassigned stage"
                options={workflows}
              />
              <Select
                name="owner"
                label="Assigned to"
                defaultValue={l.owner || ''}
                placeholder="Unassigned"
                options={data.users
                  .filter((u) => !u.disabled && u.role !== 'viewer')
                  .map((u) => ({ id: u.email, name: u.name }))}
              />
              <label>
                Reminder · IST
                <input name="reminder" type="datetime-local" defaultValue={local(l.reminder)} />
              </label>
              <label>
                Next action
                <input name="action" defaultValue={l.action || ''} />
              </label>
            </div>
            <label>
              Internal note
              <textarea name="note" maxLength={2000} />
            </label>
            {history?.notes.map((n, i) => (
              <div key={i}>
                <small>
                  {fmt(n.at)} · {n.author}
                </small>
                <p>{n.body}</p>
              </div>
            ))}
            {props.notice && (
              <div role="alert" className="callout">
                {props.notice}
              </div>
            )}
            <button className="primary" disabled={busy || stale}>
              Save follow-up
            </button>
          </form>
        )}
      </div>
    </Dialog>
  )
}
export function Reports({ data, submit, busy }) {
  const { reports, logs, cfg, mailReady, user } = data
  return (
    <div className="stack">
      <div className="reportGrid">
        {['daily', 'weekly', 'monthly'].map((k, i) => (
          <div className="box stack" key={k}>
            <FileText color="#e76728" />
            <h3>{k[0].toUpperCase() + k.slice(1)} report</h3>
            <p>{['Previous day', 'Previous Monday–Sunday', 'Previous calendar month'][i]}</p>
            <small>
              {['Every day', 'Mondays', 'First day'][i]} at {cfg[k]} IST
            </small>
            <button
              disabled={busy}
              onClick={() =>
                submit('generate/' + k, {}, (r) => {
                  window.location.href = '/api/archive/' + r.id
                })
              }
            >
              <FileDown />
              Generate PDF
            </button>
          </div>
        ))}
      </div>
      <div className="box stack">
        <h2>Dated archive</h2>
        {reports.length ? (
          reports.map((r) => (
            <div className="between entry" key={r.id}>
              <div>
                <b>
                  {r.kind.toUpperCase()} · {r.period}
                </b>
                <small>{fmt(r.generated)} IST</small>
              </div>
              <FileLink path={'archive/' + r.id} />
            </div>
          ))
        ) : (
          <Empty title="No reports yet" hint="Generate a PDF above to start your archive." />
        )}
      </div>
      {user.role === 'admin' && (
        <div className="box stack">
          <div className="between">
            <h2>Internal email</h2>
            <button disabled={!mailReady || busy} onClick={() => submit('generate/test')}>
              <Mail />
              Queue test email
            </button>
          </div>
          <p>
            {mailReady
              ? 'Reports go only to allowlisted internal recipients.'
              : 'Enable Gmail report delivery in Source Health or configure SMTP and an internal test address.'}
          </p>
          {logs.map((l) => (
            <div key={l.id}>
              {fmt(l.updated)} · {l.recipient} · {l.state} · {l.attempts} attempt(s)<small>{l.message}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
export function Sources({ api, data, submit, busy, now, add, browse, importMail }) {
  return (
    <div className="stack">
      <div className="box">
        <b>Partial coverage · Worker {age(data.worker, now)}</b>
        <p>
          Manual sources require an authorized import. An unchecked source has unknown demand. All times IST.
        </p>
      </div>
      {sourceList
        .toSorted((a, b) => Number(b.id === 'gmail') - Number(a.id === 'gmail'))
        .map((s) => {
          const row = data.sources.find((x) => x.id === s.id)
          const enabled = data.user.role === 'admin' && row.ready && (s.id !== 'dairy' || data.cfg.wide)
          return (
            <div className="box stack" key={s.id}>
              <div className="between">
                <Source id={s.id} />
                <Pill value={health(row, now)} />
              </div>
              <p>{s.coverage}</p>
              {s.id === 'gmail' && <GoogleSetup data={data} submit={submit} busy={busy} />}
              {s.id === 'indiamart' && (
                <small>
                  Confirmed account scope ·{' '}
                  {data.scope ? JSON.stringify(data.scope) : 'Unverified. No lead types assumed.'}
                </small>
              )}
              <small>
                Last success · {fmt(row.last_ok)} · {age(row.last_ok, now)} &nbsp; Check attempted ·{' '}
                {fmt(row.checked)}
              </small>
              {row.message && <b>{row.message}</b>}
              {row.enabled && ['index', 'gmail'].includes(s.mode) && (
                <small>
                  {row.state === 'failed' ? 'Retry' : 'Next scheduled check'} · {fmt(row.next_at)} IST
                </small>
              )}
              {row.checked && <CheckHistory api={api} row={row} />}
              <div className="row wrap">
                {s.url && <Out href={s.url}>Official page</Out>}
                {!!row.notices && <button onClick={() => browse(s.id)}>Review {row.notices} notices</button>}
                {data.user.role !== 'viewer' && ['gmail', 'inbox', 'justdial'].includes(s.id) && (
                  <button onClick={() => importMail(s.id)}>
                    <Mail />
                    Import email
                  </button>
                )}
                {data.user.role !== 'viewer' && s.id !== 'gmail' && (
                  <button onClick={() => add(s.id)}>
                    <Upload />
                    Import
                  </button>
                )}
                {row.enabled && data.user.role !== 'viewer' && (
                  <button onClick={() => submit('refresh/' + s.id)}>
                    <RefreshCw />
                    Refresh now
                  </button>
                )}
              </div>
              {enabled ? (
                <form
                  className="row wrap"
                  onSubmit={(e) => {
                    const v = form(e)
                    submit('source/' + s.id, { minutes: +v.minutes, enabled: v.enabled === 'on' })
                  }}
                >
                  <label className="check">
                    <input name="enabled" defaultChecked={row.enabled} type="checkbox" />
                    Enabled
                  </label>
                  <label>
                    Check / expected event interval (minutes)
                    <input type="number" name="minutes" min="5" max="10080" defaultValue={row.minutes} />
                  </label>
                  <button disabled={busy}>Save</button>
                </form>
              ) : (
                <small>
                  {s.id === 'dairy' && !data.cfg.wide
                    ? 'Enable the rest-of-Gujarat watchlist in Settings first.'
                    : s.mode === 'manual'
                      ? 'Manual import only'
                      : 'Administrator setup required · see source onboarding in README'}
                </small>
              )}
            </div>
          )
        })}
    </div>
  )
}
export function Preferences({ data, submit, busy }) {
  const { cfg, users, user, trail } = data
  if (user.role !== 'admin') return <div className="box">Administrator access required.</div>
  return (
    <div className="stack">
      <form
        className="box stack"
        onSubmit={(e) => {
          const v = form(e)
          submit('settings', { ...v, mild: !!v.mild, wide: !!v.wide })
        }}
      >
        <h2>Matching preferences</h2>
        <p>Use comma-separated values. Priority matching never excludes small or unknown quantities.</p>
        <div className="grid">
          <Inputs
            fields={{
              grades: 'Priority grades',
              products: 'Priority products',
              sizes: 'Preferred sizes',
              keywords: 'Additional keywords',
            }}
            values={cfg}
          />
        </div>
        <label className="check">
          <input name="mild" type="checkbox" defaultChecked={cfg.mild} />
          Include mild steel
        </label>
        <label className="check">
          <input name="wide" type="checkbox" defaultChecked={cfg.wide} />
          Watch the rest of Gujarat
        </label>
        <h2>Reports · IST</h2>
        <div className="grid">
          {['daily', 'weekly', 'monthly'].map((k, i) => (
            <label key={k}>
              {['Every day', 'Every Monday', 'First of the month'][i]}
              <input required name={k} type="time" defaultValue={cfg[k]} />
            </label>
          ))}
        </div>
        <label>
          Internal recipients · comma-separated
          <input
            name="recipients"
            defaultValue={cfg.recipients}
            placeholder="Deployment allowlist required"
          />
        </label>
        <div>
          <button disabled={busy} className="primary">
            Save settings
          </button>
        </div>
      </form>
      <div className="box stack">
        <h2>Team access</h2>
        {users.map((u) => (
          <div key={u.email} className="between">
            <div>
              {u.name} · {u.role}
              <small>{u.email}</small>
            </div>
            {u.disabled
              ? 'Disabled'
              : user.email !== u.email && (
                  <button onClick={() => submit('disable', { email: u.email })}>Disable</button>
                )}
          </div>
        ))}
        <details>
          <summary>Add a team member</summary>
          <form
            className="stack"
            onSubmit={(e) => {
              const f = e.currentTarget
              submit('users', form(e), () => f.reset())
            }}
          >
            <label>
              Name
              <input name="name" required />
            </label>
            <label>
              Email
              <input name="email" type="email" required />
            </label>
            <label>
              Password
              <input name="password" type="password" required minLength="12" />
            </label>
            <Select label="Role" name="role" options={['staff', 'viewer', 'admin']} />
            <button disabled={busy}>Create user</button>
          </form>
        </details>
      </div>
      <details className="box">
        <summary>Recent audit trail</summary>
        {trail.map((r) => (
          <p key={r.id}>
            {fmt(r.at)} · {r.actor} · {r.event} · {r.subject}
          </p>
        ))}
      </details>
    </div>
  )
}
