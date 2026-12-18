import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import QRCode from 'qrcode'
import { z } from 'zod'
import { audit, hash, one, password, query, random, seal, transaction, unseal, verify } from './db.mjs'

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
export const insecure = () =>
  process.env.COOKIE_INSECURE === '1' && !process.env.RADAR_ORIGIN?.startsWith('https://')
const cookieName = () => (insecure() ? 'radar' : '__Host-radar')
export function sessionCookie(value = '', age = 0) {
  return {
    'Set-Cookie':
      cookieName() +
      '=' +
      value +
      '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
      age +
      (insecure() ? '' : '; Secure'),
  }
}
export function sessionKey(req) {
  const pair = (req.headers.get('cookie') || '')
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(cookieName() + '='))
  const value = pair?.split('=')[1]
  return value && /^[a-f0-9]{64}$/.test(value) ? hash(value) : null
}
export const alive = "expires>now() and last_seen>now()-interval '1 hour'"
export const currentUser = (token) =>
  token
    ? one(
        `select a.email,name,role,s.id as session, a.totp is not null as protected,
          floor(extract(epoch from (least(expires,last_seen+interval '1 hour')-now()))*1000)::int as "validMs"
          from accounts a join sessions s on a.email=s.email where token=$1 and ` +
          alive +
          ' and not disabled',
        [token],
      )
    : null
export function checkRequest(req, op) {
  if (op === 'hooks') return
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none' && (req.method === 'POST' || op === 'live'))
    throw new RequestError('Cross-site request blocked', 403)
  if (req.method !== 'POST') return
  const origin = req.headers.get('origin')
  // Next may normalize the internal URL to localhost. Use the explicit HTTPS origin behind a proxy.
  const target = new URL(process.env.RADAR_ORIGIN || req.url)
  const expected = process.env.RADAR_ORIGIN
    ? target.origin
    : target.protocol + '//' + (req.headers.get('host') || target.host)
  if (origin && origin !== expected) throw new RequestError('Invalid origin', 403)
  if (req.headers.get('x-radar') !== '1') throw new RequestError('Invalid origin', 403)
}
export async function limit(key, max, seconds = 60) {
  const { tries } = await one(
    "insert into attempts values($1,1,now()+$2*interval '1 second') on conflict(id) do update set tries=case when attempts.until_at<now() then 1 else attempts.tries+1 end,until_at=case when attempts.until_at<now() then excluded.until_at else attempts.until_at end returning tries",
    [hash(key), seconds],
  )
  if (tries > max)
    throw new RequestError('Too many attempts. Try again in ' + Math.ceil(seconds / 60) + ' minute(s).', 429)
}
// RFC 4648 enrollment keys and RFC 6238 30-second counters. Store raw 160-bit seeds encrypted.
export function base32(bytes) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let out = '',
    bits = 0,
    word = 0
  for (const b of bytes) {
    word = (word << 8) | b
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += abc[(word >>> bits) & 31]
    }
  }
  if (bits) out += abc[(word << (5 - bits)) & 31]
  return out
}
export function otp(seed, counter) {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(counter))
  const bytes = createHmac('sha1', seed).update(msg).digest()
  return String((bytes.readUInt32BE(bytes[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
}
function accept(seed, code, last) {
  const step = Math.floor(Date.now() / 30000)
  if (!/^[0-9]{6}$/.test(code)) return
  for (const c of [step, step - 1, step + 1]) {
    if (c > Number(last) && timingSafeEqual(Buffer.from(code), Buffer.from(otp(seed, c)))) return c
  }
}
const normalizeCode = (v) =>
  String(v || '')
    .replace(/[\s-]/g, '')
    .toUpperCase()
const supplied = z.string().trim().max(50).optional().transform(normalizeCode)
async function consume(q, row, code) {
  const step = accept(unseal(row.totp), code, row.last_counter)
  if (step) {
    await q('update accounts set last_counter=$2 where email=$1', [row.email, step])
    return true
  }
  if (!/^[A-F0-9]{20}$/.test(code)) return false
  const digest = hash(code)
  if (!row.recovery.includes(digest)) return false
  await q('update accounts set recovery=array_remove(recovery,$2) where email=$1', [row.email, digest])
  await audit(row.email, 'Used one-time recovery code', '', q)
  return true
}
const pass = z.string().min(1).max(512)
const authSchema = z.object({ email: z.email().max(250).toLowerCase(), password: pass, code: supplied })
function deviceInfo(req) {
  const raw = req.headers.get('user-agent') || ''
  const browser = /Edg\//.test(raw)
    ? 'Edge'
    : /Firefox|FxiOS/.test(raw)
      ? 'Firefox'
      : /Chrome|CriOS/.test(raw)
        ? 'Chrome'
        : /Safari/.test(raw)
          ? 'Safari'
          : 'Browser'
  const os = /Android/.test(raw)
    ? 'Android'
    : /iPhone|iPad/.test(raw)
      ? 'iOS'
      : /Windows/.test(raw)
        ? 'Windows'
        : /Macintosh/.test(raw)
          ? 'macOS'
          : /Linux/.test(raw)
            ? 'Linux'
            : 'Unknown device'
  return browser + ' · ' + os
}
export async function signIn(input, req) {
  const { email, password: plain, code } = authSchema.parse(input)
  await limit('login:' + email, 8, 900)
  const a = await one('select pass from accounts where email=$1 and not disabled', [email])
  if (!(await verify(plain, a?.pass))) {
    await audit(email, 'Login rejected')
    throw new RequestError('Invalid credentials', 401)
  }
  const token = random()
  const result = await transaction(async (q) => {
    const [row] = await q('select * from accounts where email=$1 and not disabled for update', [email])
    if (!row || row.pass !== a.pass) throw new RequestError('Sign in again', 401)
    if (row.totp && !(await consume(q, row, code))) {
      if (code) await audit(email, 'Second factor rejected', '', q)
      return {
        mfa: true,
        error: code
          ? 'Invalid or already used code. Try the next code.'
          : 'Enter your authenticator or recovery code.',
      }
    }
    await q("insert into sessions(token,email,expires,device) values($1,$2,now()+interval '12 hours',$3)", [
      hash(token),
      email,
      deviceInfo(req),
    ])
    await q(
      'delete from sessions where token in (select token from sessions where email=$1 order by started desc offset 10)',
      [email],
    )
    await q('delete from attempts where id=$1', [hash('login:' + email)])
    await audit(email, 'Login', deviceInfo(req), q)
    return { token }
  })
  return result
}
export async function securityDetails(user) {
  const sessions = await query(
    'select id,device,started,last_seen,expires,id=$2 as current from sessions where email=$1 and ' +
      alive +
      ' order by started desc',
    [user.email, user.session],
  )
  const acc = await one(
    'select cardinality(recovery) as remaining,totp is not null as enabled from accounts where email=$1',
    [user.email],
  )
  const recent = await query(
    'select id,at,event,subject from audit where actor=$1 and event=any($2) order by id desc limit 12',
    [
      user.email,
      [
        'Login',
        'Login rejected',
        'Password changed',
        'Second factor rejected',
        'Used one-time recovery code',
        'Two-step verification enabled',
        'Two-step verification disabled',
        'Signed out another device',
        'Signed out other devices',
        'Recovery codes replaced',
      ],
    ],
  )
  return { ...acc, sessions, recent }
}
export async function revoke(user, id) {
  if (id !== 'others') z.uuid().parse(id)
  const removed = await query(
    'delete from sessions where email=$1 and id<>$2 and ($3::uuid is null or id=$3) returning id',
    [user.email, user.session, id === 'others' ? null : id],
  )
  await audit(user.email, id === 'others' ? 'Signed out other devices' : 'Signed out another device')
  return { message: removed.length ? 'Signed out on ' + removed.length + ' device(s)' : 'No other sessions' }
}
const actionSchema = z.object({ current: pass, code: supplied, next: z.string().min(12).max(512).optional() })
export async function accountChange(user, op, input) {
  const { current, code, next } = actionSchema.parse(input)
  if (!['begin', 'confirm', 'disable', 'replace', 'password'].includes(op))
    throw new RequestError('Unknown account action')
  await limit('security:' + user.email, 8, 900)
  const a = await one('select pass from accounts where email=$1', [user.email])
  if (!(await verify(current, a?.pass))) throw new RequestError('Incorrect current password', 403)
  const result = await transaction(async (q) => {
    const [row] = await q('select * from accounts where email=$1 and not disabled for update', [user.email])
    if (
      !row ||
      row.pass !== a.pass ||
      !(await q('select id from sessions where id=$1 and ' + alive, [user.session])).length
    )
      throw new RequestError('Sign in again', 401)
    if (op === 'begin') {
      if (row.totp) throw new RequestError('Already enabled')
      const seed = randomBytes(20),
        key = base32(seed)
      const uri =
        'otpauth://totp/Aarti%20Enterprise:' +
        encodeURIComponent(user.email) +
        '?' +
        new URLSearchParams({
          secret: key,
          issuer: 'Aarti Enterprise',
          algorithm: 'SHA1',
          digits: '6',
          period: '30',
        })
      await q("update sessions set pending_seed=$1,pending_until=now()+interval '10 minutes' where id=$2", [
        seal(seed),
        user.session,
      ])
      return { key, qr: await QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', margin: 3, width: 220 }) }
    }
    let event
    let codes
    if (op === 'confirm') {
      if (row.totp) throw new RequestError('Already enabled')
      const [pending] = await q(
        'select pending_seed from sessions where id=$1 and pending_until>now() for update',
        [user.session],
      )
      if (!pending?.pending_seed) throw new RequestError('Enrollment expired. Start again.')
      const counter = accept(unseal(pending.pending_seed), code, 0)
      if (!counter) throw new RequestError('Incorrect code. Check the time on your phone.', 403)
      await q('update accounts set totp=$1,last_counter=$2 where email=$3', [
        pending.pending_seed,
        counter,
        user.email,
      ])
      event = 'Two-step verification enabled'
    } else {
      if (!row.totp && op !== 'password') throw new RequestError('Two-step verification is off')
      if (row.totp && !(await consume(q, row, code)))
        throw new RequestError('Invalid or already used code. Try the next code.', 403)
      if (op === 'disable') {
        await q("update accounts set totp=null,last_counter=0,recovery='{}' where email=$1", [user.email])
        event = 'Two-step verification disabled'
      } else if (op === 'password') {
        if (!next || current === next)
          throw new RequestError('Choose a different password of at least 12 characters.')
        await q('update accounts set pass=$2 where email=$1', [user.email, await password(next)])
        event = 'Password changed'
      } else event = 'Recovery codes replaced'
    }
    if (op === 'confirm' || op === 'replace') {
      codes = Array.from({ length: 10 }, () =>
        randomBytes(10).toString('hex').toUpperCase().match(/.{5}/g).join('-'),
      )
      await q('update accounts set recovery=$1 where email=$2', [
        codes.map((c) => hash(normalizeCode(c))),
        user.email,
      ])
    }
    await q('delete from sessions where email=$1 and id<>$2', [user.email, user.session])
    await q('update sessions set pending_seed=null,pending_until=null where id=$1', [user.session])
    await audit(user.email, event, '', q)
    return { codes, message: event + '. Other devices signed out.' }
  })
  await query('delete from attempts where id=$1', [hash('security:' + user.email)])
  return result
}
