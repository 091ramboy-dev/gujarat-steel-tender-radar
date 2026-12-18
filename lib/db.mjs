import 'dotenv/config'
import pg from 'pg'
import { liveDDL } from './schema.mjs'
import { promisify } from 'node:util'
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto'
import { defaults, sourceList } from './core.mjs'
export const hash = (x) => createHash('sha256').update(x).digest('hex')
export const random = () => randomBytes(32).toString('hex')
export function key() {
  const k = process.env.RADAR_KEY || ''
  if (!/^[a-f0-9]{64}$/i.test(k)) throw Error('RADAR_KEY must be 32 random bytes in hex')
  return Buffer.from(k, 'hex')
}
export function seal(value, k = key()) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', k, iv)
  const data = Buffer.concat([cipher.update(value), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data])
}
export function unseal(value, k = key()) {
  const cipher = createDecipheriv('aes-256-gcm', k, value.subarray(0, 12))
  cipher.setAuthTag(value.subarray(12, 28))
  return Buffer.concat([cipher.update(value.subarray(28)), cipher.final()])
}
const derive = promisify(scrypt)
export async function password(pass, salt = random()) {
  return salt + ':' + (await derive(pass, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 })).toString('hex')
}
export async function verify(pass, encoded) {
  const value = await password(pass, encoded?.split(':')[0])
  return !!encoded && timingSafeEqual(Buffer.from(value), Buffer.from(encoded))
}
export function pool() {
  if (!process.env.DATABASE_URL) throw Error('Set DATABASE_URL')
  if (!globalThis.radarPool) {
    const p = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 8,
      connectionTimeoutMillis: 5000,
      options: '-c timezone=UTC',
    })
    p.on('error', (e) => {
      if (!p.ending) console.error('PostgreSQL idle connection lost', e.code)
    })
    globalThis.radarPool = p
  }
  return globalThis.radarPool
}
export const query = (sql, args) =>
  pool()
    .query(sql, args)
    .then((r) => r.rows)
export const one = async (sql, args) => (await query(sql, args))[0]
export async function transaction(fn) {
  const c = await pool().connect()
  try {
    await c.query('BEGIN')
    const result = await fn(async (sql, params) => (await c.query(sql, params)).rows)
    await c.query('COMMIT')
    return result
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
}
export const audit = (actor, event, subject = '', q = query) =>
  q('insert into audit(actor,event,subject) values($1,$2,$3)', [actor, event, String(subject)])
export async function settings() {
  const row = await one('select demo,config from settings where id=1')
  if (!row || row.demo) throw Error('Workspace mode mismatch')
  return { ...defaults, ...row.config }
}
export async function vault() {
  const row = await one('select secrets from settings where id=1')
  return row?.secrets ? JSON.parse(unseal(row.secrets).toString()) : {}
}
export async function migrate() {
  key()
  await query(`create table if not exists settings(id int primary key check(id=1),demo boolean not null,config jsonb not null,secrets bytea,heartbeat timestamptz);
 create table if not exists accounts(email text primary key,name text not null,role text check(role in ('admin','staff','viewer')),pass text not null, disabled boolean default false);
 create table if not exists sessions(token text primary key,email text references accounts,expires timestamptz);
 create table if not exists attempts(id text primary key,tries int not null,until_at timestamptz not null);
 create table if not exists audit(id bigserial primary key,at timestamptz default now(),actor text,event text,subject text);
 create table if not exists public_files(url text primary key,digest text,checked timestamptz default now(),pages jsonb,body bytea);
 create table if not exists sources(id text primary key,enabled boolean default false,minutes integer default 30,state text default 'idle',last_ok timestamptz,checked timestamptz,next_at timestamptz default now(),failures int default 0,message text default '',etag text,modified text);
 alter table settings add column if not exists oauth_pending bytea, add column if not exists oauth_expires timestamptz, add column if not exists setup_digest text, add column if not exists setup_expires timestamptz;
 alter table sources add column if not exists cursor_data jsonb, add column if not exists snapshot jsonb;
 create index if not exists by_source_due on sources(enabled,next_at);
 create table if not exists gmail_messages(account text,id text,imported timestamptz default now(),primary key(account,id));
 create table if not exists leads(id uuid primary key default gen_random_uuid(),canonical text unique,record jsonb not null,created timestamptz default now(),changed timestamptz,change text,stage text default '',saved boolean default false,owner text,reminder timestamptz,action text);
 create table if not exists identities(key text primary key,lead uuid references leads);
 create table if not exists revisions(id bigserial primary key,lead uuid references leads,source text references sources,external text,digest text,data jsonb not null,at timestamptz default now(),actor text,kind text,attachment bytea,filename text);
 create index if not exists by_external on revisions(source,external);
 create index if not exists history on revisions(lead,id desc);
 create table if not exists notes(id bigserial primary key,lead uuid references leads,at timestamptz default now(),author text,body text);
 create table if not exists reports(id uuid primary key default gen_random_uuid(),job text unique,kind text,period text,generated timestamptz,summary text,document bytea);
 create table if not exists mail(id bigserial primary key,report uuid references reports,recipient text,state text default 'queued',attempts int default 0,updated timestamptz default now(),next_at timestamptz default now(),message text,unique(report,recipient));`)
  await query('insert into settings(id,demo,config) values(1,$1,$2) on conflict do nothing', [
    false,
    defaults,
  ])
  await settings()
  await query(liveDDL)
  for (const s of sourceList)
    await query('insert into sources(id,enabled) values($1,$2) on conflict do nothing', [
      s.id,
      ['iit', 'iitoff', 'gacl', 'gsfc'].includes(s.id),
    ])
}
export async function addUser(name, email, role, pass) {
  if (!pass || pass.length < 12 || !email || !name)
    throw Error('Use a name, email and at least 12 password characters')
  await query('insert into accounts(name,email,role,pass) values($1,$2,$3,$4)', [
    name,
    email.toLowerCase(),
    role,
    await password(pass),
  ])
}
export async function initialize() {
  await migrate()
  if (!(await one("select email from accounts where role='admin'"))) {
    await addUser(
      process.env.ADMIN_NAME || 'Aarti Admin',
      process.env.ADMIN_EMAIL,
      'admin',
      process.env.ADMIN_PASSWORD,
    )
  }
  if (process.env.INTEGRATION_SECRETS) {
    const value = JSON.parse(process.env.INTEGRATION_SECRETS)
    if ('gmail' in value) throw Error('Configure Gmail via Source Health')
    const { gmail } = await vault()
    if (gmail) {
      value.gmail = gmail
      if (gmail.outbound && !value.smtp) {
        value.testTo = gmail.account
        value.allowedRecipients = gmail.account
      }
    }
    await query('update settings set secrets=$1', [seal(JSON.stringify(value))])
  }
}
export async function claimAdmin({ name, email, code, password: pass }) {
  return transaction(async (q) => {
    const [claimed] = await q(
      'update settings set setup_digest=null, setup_expires=null where id=1 and setup_digest=$1 and setup_expires>now() and not exists (select 1 from accounts) returning id',
      [hash(code)],
    )
    if (!claimed) return false
    await q("insert into accounts(name,email,role,pass) values ($1,$2,'admin',$3)", [
      name,
      email,
      await password(pass),
    ])
    await audit(email, 'Administrator activated', '', q)
    return true
  })
}
