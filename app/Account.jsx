'use client'
import { useEffect, useState } from 'react'
import {
  LockKeyhole,
  MonitorSmartphone,
  ShieldCheck,
  KeyRound,
  History,
  Download,
  LogOut,
  Settings,
} from 'lucide-react'
import { Dialog } from './widgets'
import { age, fmt } from '../lib/core.mjs'

const titles = {
  begin: 'Set up two-step verification',
  disable: 'Disable two-step verification',
  password: 'Change password',
  replace: 'Replace recovery codes',
}
function saveCodes(codes) {
  const a = document.createElement('a')
  a.download = 'Aarti-recovery-codes.txt'
  a.href = URL.createObjectURL(
    new Blob(
      [
        'Aarti Enterprise • Tender Radar\nSingle-use recovery codes. Keep private.\n\n' +
          codes.join('\n') +
          '\n',
      ],
      { type: 'text/plain' },
    ),
  )
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export default function Account({ user, api, submit, load, close, go, now }) {
  const [data, set] = useState(null),
    [mode, modeTo] = useState(''),
    [pending, stage] = useState(null),
    [codes, display] = useState(null),
    [error, problem] = useState(''),
    [busy, wait] = useState(false)
  async function refresh() {
    try {
      set(await api('security'))
    } catch (err) {
      problem(err.message)
    }
  }
  useEffect(() => {
    refresh()
  }, [])
  function select(target) {
    problem('')
    modeTo(target)
    stage(null)
  }
  async function perform(path, body) {
    problem('')
    wait(true)
    try {
      const result = await api(path, body)
      if (result.qr) {
        stage(result)
        return
      }
      if (result.codes) display(result.codes)
      select('')
      await Promise.all([load(), refresh()])
    } catch (e) {
      problem(e.message)
    } finally {
      wait(false)
    }
  }
  function exit() {
    if (
      !busy &&
      (!codes || window.confirm('Have you stored your recovery codes? You cannot view these codes again.'))
    )
      close()
  }
  return (
    <Dialog close={exit} title={codes ? 'Save your recovery codes' : titles[mode] || 'Account & security'}>
      <div className="pad stack accountPanel">
        {codes ? (
          <>
            <p>
              Each code replaces one authenticator code at sign-in. Store the codes in a private password
              manager. This is the only time they will be shown.
            </p>
            <div className="backupCodes">
              {codes.map((code) => (
                <code key={code}>{code}</code>
              ))}
            </div>
            <button onClick={() => saveCodes(codes)}>
              <Download />
              Download codes
            </button>
            <button className="primary" onClick={() => display(null)}>
              I’ve saved my recovery codes
            </button>
          </>
        ) : mode ? (
          <form
            key={mode}
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              perform(
                mode === 'password' ? 'password' : 'mfa/' + (pending ? 'confirm' : mode),
                Object.fromEntries(new FormData(e.currentTarget)),
              )
            }}
          >
            {mode === 'begin' && !pending && (
              <p>
                Confirm your password to pair an authenticator app. Generate a time-based code on your phone
                for each new sign-in.
              </p>
            )}
            {mode === 'replace' && <p>Your previous recovery codes will stop working.</p>}
            {mode === 'disable' && (
              <p>Anyone with your password will be able to sign in after this change.</p>
            )}
            <label>
              Current password
              <input type="password" name="current" required autoComplete="current-password" />
            </label>
            {mode === 'password' && (
              <label>
                New password
                <input
                  type="password"
                  name="next"
                  minLength={12}
                  maxLength={512}
                  required
                  autoComplete="new-password"
                  placeholder="At least 12 characters"
                />
              </label>
            )}
            {pending && (
              <>
                <p>Scan with your authenticator app within 10 minutes. Keep this QR code private.</p>
                <img
                  className="qr"
                  width={205}
                  height={205}
                  alt="Secret authenticator QR code"
                  src={pending.qr}
                />
                <details>
                  <summary>Enter the setup key manually</summary>
                  <code className="secretKey">{pending.key}</code>
                </details>
              </>
            )}
            {(pending || data?.enabled) && (
              <label>
                {pending ? 'Six-digit authenticator code' : 'Authenticator or recovery code'}
                <input
                  required
                  name="code"
                  inputMode={pending ? 'numeric' : 'text'}
                  autoComplete="one-time-code"
                  pattern={pending ? '[0-9]{6}' : undefined}
                  maxLength="32"
                />
              </label>
            )}
            {!pending && mode === 'begin' ? null : (
              <small>Other devices will be signed out. Use a fresh code for each change.</small>
            )}
            {error && (
              <div role="alert" className="callout">
                {error}
              </div>
            )}
            <div className="row wrap">
              <button type="button" disabled={busy} onClick={() => select('')}>
                Cancel
              </button>
              <button disabled={busy} className="primary">
                {mode === 'begin' ? (pending ? 'Verify and enable' : 'Show QR code') : titles[mode]}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="between">
              <div>
                <h3>{user.name}</h3>
                <small>
                  {user.email} · {user.role}
                </small>
              </div>
              <button onClick={() => submit('logout')}>
                <LogOut />
                Sign out
              </button>
            </div>
            {error && (
              <div className="callout" role="alert">
                {error}
              </div>
            )}
            {data && (
              <>
                <div className="securityBox stack">
                  <div className="between">
                    <h3>
                      <ShieldCheck size={18} /> Two-step verification
                    </h3>
                    <span className={'pill ' + (data.enabled ? 'connected' : '')}>
                      {data.enabled ? 'On' : 'Off'}
                    </span>
                  </div>
                  {data.enabled ? (
                    <>
                      <p>{data.remaining} single-use recovery codes left.</p>
                      <div className="row wrap">
                        <button onClick={() => select('replace')}>Replace codes</button>
                        <button onClick={() => select('disable')}>Disable</button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p>Protect your account with an authenticator app and offline recovery codes.</p>
                      <button className="primary" onClick={() => select('begin')}>
                        <KeyRound />
                        Set up authenticator
                      </button>
                    </>
                  )}
                </div>
                <button onClick={() => select('password')}>
                  <LockKeyhole />
                  Change password
                </button>
                <h3>
                  <MonitorSmartphone size={18} /> Active sessions · {data.sessions.length}
                </h3>
                <small>
                  Sessions expire after an hour of inactivity or 12 hours from sign-in. All times IST.
                </small>
                {data.sessions.map((s) => (
                  <div className="device between" key={s.id}>
                    <div>
                      <b>{s.device}</b>
                      <small>Signed in {fmt(s.started)}</small>
                      <small>Last active {age(s.last_seen, now)}</small>
                    </div>
                    {s.current ? (
                      <span className="pill connected">This session</span>
                    ) : (
                      <button disabled={busy} onClick={() => perform('revoke/' + s.id, {})}>
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
                {data.sessions.length > 1 && (
                  <button disabled={busy} onClick={() => perform('revoke/others', {})}>
                    Sign out all other devices
                  </button>
                )}
                <details>
                  <summary>
                    <History size={16} /> Recent security activity
                  </summary>
                  {data.recent.map((e) => (
                    <div className="device" key={e.id}>
                      <b>{e.event}</b>
                      <small>
                        {fmt(e.at)} {e.subject}
                      </small>
                    </div>
                  ))}
                </details>
              </>
            )}
            {user.role === 'admin' && (
              <button onClick={() => go('Settings')}>
                <Settings />
                Settings
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
