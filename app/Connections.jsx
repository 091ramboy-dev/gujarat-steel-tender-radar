'use client'
import { useState, useEffect } from 'react'
import { Mail, Upload, ArrowUpRight, ChevronRight, Radio } from 'lucide-react'
import { Dialog, Out, Empty, Select } from './widgets'
import { fmt, src, age, health } from '../lib/core.mjs'

export function GoogleSetup({ data, submit, busy }) {
  const g = data.google
  if (!g) return null
  if (g.account)
    return (
      <div className="stack">
        <b>
          {g.account} · {g.label}
        </b>
        <small>
          {g.outbound ? 'Internal email enabled for ' + g.recipient : 'Read only · Gmail sending disabled'}
        </small>
        <button
          onClick={() => {
            if (window.confirm('Stop checking this label and remove the stored Google credentials?'))
              submit('google/disconnect')
          }}
        >
          Disconnect Google
        </button>
      </div>
    )
  return (
    <details className="authSetup">
      <summary>Connect Gmail or Google Workspace</summary>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const v = Object.fromEntries(new FormData(e.currentTarget))
          submit('google/start', { ...v, outbound: !!v.outbound }, (r) => window.location.assign(r.url))
        }}
      >
        <p>
          Create a custom Gmail label for received business enquiries only. Apply it only to authorized
          messages. Each check reads up to 25 messages in that label.
        </p>
        <p>
          Enable the Gmail API and create a web application OAuth client in{' '}
          <Out href="https://console.cloud.google.com/auth/clients">Google Cloud</Out>. Register this exact
          redirect URI.
        </p>
        <code>{g.redirect || 'Set RADAR_ORIGIN to the HTTPS app address first.'}</code>
        <label>
          Gmail label
          <input name="label" defaultValue="Aarti Leads" required />
        </label>
        <label>
          Google client ID
          <input name="client" autoComplete="off" required />
        </label>
        <label>
          Google client secret
          <input type="password" name="secret" autoComplete="new-password" required />
        </label>
        <small>
          Google grants read access to the mailbox. Use a dedicated business account. Radar requests messages
          only in your selected custom label. Credentials are encrypted.
        </small>
        <label className="check">
          <input type="checkbox" name="outbound" />
          Also authorize internal reports to the connected address. Scheduled recipients are set separately in
          Settings.
        </label>
        <button disabled={!g.redirect || busy} className="primary">
          Continue to Google <ArrowUpRight />
        </button>
      </form>
    </details>
  )
}
export function MailImport({ api, load, close, source }) {
  const [running, setRunning] = useState(false),
    [updates, setUpdates] = useState([])
  async function run(e) {
    e.preventDefault()
    const f = e.currentTarget.elements
    const files = Array.from(f.messages.files)
    if (files.length > 50) {
      setUpdates(['Select up to 50 messages per batch.'])
      return
    }
    const source = f.origin.value
    setRunning(true)
    setUpdates([])
    for (const file of files) {
      let line
      try {
        if (file.size > 8000000 || !/\.eml$/i.test(file.name)) throw Error('Select a .eml file up to 8 MB')
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(Error('File could not be read'))
          reader.readAsDataURL(file)
        })
        const res = await api('mail-import', { data, name: file.name, source })
        line =
          res.result === 'duplicate'
            ? 'Already imported'
            : res.type === 'enquiry'
              ? 'Enquiry · confirm availability'
              : 'Prospect · verify request'
      } catch (err) {
        line = err.message
      }
      setUpdates((rows) => [...rows, file.name + ' · ' + line])
    }
    await load()
    setRunning(false)
  }
  return (
    <Dialog title="Import business email" close={running ? () => {} : close}>
      <form className="pad stack" onSubmit={run}>
        <p>
          Open a received enquiry in Gmail and choose More → Download message. Select only authorized business
          enquiries. The original email is stored as evidence.
        </p>
        <Select
          label="Message source"
          name="origin"
          disabled={running}
          defaultValue={source === 'justdial' ? 'justdial' : 'inbox'}
          options={[
            { id: 'inbox', name: 'Gmail or business inbox' },
            { id: 'justdial', name: 'Justdial business enquiries' },
          ]}
        />
        <label>
          Saved messages
          <input
            name="messages"
            type="file"
            accept=".eml,message/rfc822"
            multiple
            required
            disabled={running}
          />
        </label>
        <small>
          Up to 50 messages · 8 MB each. Check delivery and availability in Private Leads. Import authorized
          attachments separately.
        </small>
        <div aria-live="polite" className="mailupdates">
          {updates.map((v, i) => (
            <p key={i}>{v}</p>
          ))}
        </div>
        <div className="actions">
          <button type="button" disabled={running} onClick={close}>
            Close
          </button>
          <button className="primary" disabled={running}>
            <Upload />
            {running ? 'Importing…' : 'Import messages'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
export function NoticeBrowser({ id, api, close, review, viewer }) {
  const [result, show] = useState(null),
    [search, set] = useState('')
  useEffect(() => {
    api('notices/' + id)
      .then(show)
      .catch(() => show({ error: true }))
  }, [id])
  const rows = result?.rows?.filter((r) =>
    [r.title, r.reference, r.original].join(' ').toLowerCase().includes(search.toLowerCase()),
  )
  return (
    <Dialog title={src(id).name + ' notices'} close={close} wide>
      <div className="pad stack">
        <p>
          Last successful check · {fmt(result?.last)} IST. These are index entries. Verify the original
          documents before treating any entry as demand.
        </p>
        <input
          type="search"
          aria-label="Search notices"
          placeholder="Search title or reference"
          value={search}
          onChange={(e) => set(e.target.value)}
        />
        {!result ? (
          'Loading…'
        ) : result.error ? (
          'Index unavailable'
        ) : !rows?.length ? (
          <Empty title="No notices found" hint="Try a different search." />
        ) : (
          <>
            <small>{rows.length} entries</small>
            {rows.map((r, i) => (
              <article className="reviewRow" key={i}>
                <b>{r.title}</b>
                <small>
                  {[
                    r.reference,
                    r.issue && 'Issued ' + r.issue,
                    r.deadline ? 'Cutoff ' + fmt(r.deadline) : r.deadlineDate,
                    r.state,
                    r.relevant ? 'Material match' : 'No index match',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                <div className="row wrap">
                  <Out href={r.url}>View original</Out>
                  {!viewer && (
                    <button onClick={() => review({ ...r, source: id, state: r.state || 'Unverified' })}>
                      Review & add BOQ
                    </button>
                  )}
                </div>
              </article>
            ))}
          </>
        )}
      </div>
    </Dialog>
  )
}
export function Coverage({ data, now, browse, go, importMail }) {
  const indexes = data.sources.filter((s) => src(s.id).mode === 'index' && s.enabled)
  const checked = indexes.filter((s) => s.last_ok)
  const count = checked.reduce((n, s) => n + (s.notices || 0), 0)
  return (
    <section className="scanPanel">
      <div className="between">
        <h2>
          <Radio size={19} /> Public notice checks
        </h2>
        <button className="plain" onClick={() => go('Source Health')}>
          Source health <ChevronRight size={15} />
        </button>
      </div>
      <p>
        {checked.length
          ? count +
            (count === 1 ? ' entry' : ' entries') +
            ' in the latest successful checks. Select a source to inspect its notices.'
          : 'Waiting for the first successful check.'}{' '}
        Coverage is partial.
      </p>
      <div className="scanGrid">
        {indexes.map((s) => (
          <button key={s.id} disabled={!s.notices} onClick={() => browse(s.id)}>
            <span>{src(s.id).name}</span>
            <b>
              {s.notices ?? '—'} <ChevronRight size={16} />
            </b>
            <small>{health(s, now) === 'Connected' ? age(s.last_ok, now) : health(s, now)}</small>
          </button>
        ))}
      </div>
      {data.user.role !== 'viewer' && !data.sources.find((s) => s.id === 'gmail')?.enabled && (
        <div className="mailBar">
          <div>
            <Mail size={19} />
            <span>Bring in private enquiries from a Gmail label or a Justdial email export.</span>
          </div>
          <div className="row wrap">
            <button onClick={() => importMail('inbox')}>Import email</button>
            {data.user.role === 'admin' && <button onClick={() => go('Source Health')}>Set up Gmail</button>}
          </div>
        </div>
      )}
    </section>
  )
}
