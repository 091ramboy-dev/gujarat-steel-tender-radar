// Single-machine launch for a private HTTPS reverse proxy. Compose uses external PostgreSQL.
import { provisionRuntime } from './runtime-role.mjs'
import { cluster, localKey } from './local.mjs'
import { hash, migrate, pool, one, random, query } from '../lib/db.mjs'
import { spawn } from 'node:child_process'
import { existsSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'dotenv'
import { once } from 'node:events'
process.umask(0o077)
const root = resolve('.runtime/live')
const pg = await cluster('live', 55445, true)
let runtimeURL
try {
  await migrate()
  runtimeURL = await provisionRuntime(localKey(root + '/runtime'))
  const pending = await one(
    'select setup_digest, setup_expires>now() as valid from settings where id=1 and not exists (select 1 from accounts)',
  )
  const file = root + '/activation.txt'
  if (
    pending &&
    (!pending.valid || !existsSync(file) || hash(readFileSync(file, 'utf8').trim()) !== pending.setup_digest)
  ) {
    const code = random()
    writeFileSync(file, code + '\n', { mode: 0o600 })
    await query(
      "update settings set setup_digest=$1,setup_expires=now()+interval '7 days' where id=1 and not exists(select 1 from accounts)",
      [hash(code)],
    )
  }
  if (pending) console.log('First administrator setup file in .runtime/live/activation.txt')
} catch (error) {
  await pg.stop()
  throw error
} finally {
  await pool().end()
}
const env = { ...process.env, DATABASE_URL: runtimeURL }
for (const k of [
  'ADMIN_EMAIL',
  'POSTGRES_PASSWORD',
  'RADAR_DB_PASSWORD',
  'ADMIN_PASSWORD',
  'BACKUP_KEY',
  'INTEGRATION_SECRETS',
  'COOKIE_INSECURE',
])
  delete env[k]
if (existsSync(root + '/network.env')) {
  const vars = parse(readFileSync(root + '/network.env'))
  for (const k of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'NODE_EXTRA_CA_CERTS',
    'NODE_USE_ENV_PROXY',
    'RADAR_ORIGIN',
    'TESSDATA_PREFIX',
    'OCR_LANGS',
  ])
    if (vars[k]) env[k] = vars[k]
}
const children = new Set()
let ending = false
function run(name, args, environment = env) {
  if (ending) return
  const child = spawn(process.execPath, args, { env: environment, stdio: 'inherit' })
  children.add(child)
  child.on('exit', (code) => {
    children.delete(child)
    if (ending) return
    console.error('Restarting', name, code)
    setTimeout(() => run(name, args, environment), 10000)
  })
}
for (const sig of ['SIGTERM', 'SIGINT'])
  process.on(sig, async () => {
    if (ending) return
    ending = true
    await Promise.all(
      [...children].map(async (child) => {
        const stopped = once(child, 'exit')
        child.kill('SIGTERM')
        const timeout = setTimeout(() => child.kill('SIGKILL'), 12000)
        await stopped
        clearTimeout(timeout)
      }),
    )
    await pg.stop()
    process.exit(0)
  })
run('web', ['node_modules/next/dist/bin/next', 'start', '-p', '3000', '-H', '0.0.0.0'])
run('worker', ['scripts/worker.mjs'])
const backupEnv = {
  ...env,
  DATABASE_URL: process.env.DATABASE_URL,
  BACKUP_KEY: localKey(root + '/backup'),
  BACKUP_DIR: root + '/snapshots',
  PATH: resolve('.runtime/pg-client') + ':' + env.PATH,
}
delete backupEnv.RADAR_KEY
run('backups', ['scripts/backup.mjs', '--daily'], backupEnv)
