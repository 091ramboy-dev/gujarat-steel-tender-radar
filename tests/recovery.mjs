import { cluster } from '../scripts/local.mjs'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { initialize, random, pool, one } from '../lib/db.mjs'
import { readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const run = promisify(execFile)
const name = 'recovery-' + process.pid
const clusterDb = await cluster(name, 55443)
try {
  process.env.BACKUP_KEY = random()
  process.env.BACKUP_DIR = resolve('.runtime', name, 'backups')
  await initialize()
  await run(process.execPath, ['scripts/backup.mjs'])
  const file = (await readdir(process.env.BACKUP_DIR)).find((f) => f.endsWith('.enc'))
  assert.ok(file)
  const input = resolve(process.env.BACKUP_DIR, file),
    output = input + '.dump'
  await run(process.execPath, ['scripts/backup.mjs', '--decrypt', input, output])
  await clusterDb.createDatabase('verify')
  const url = new URL(process.env.DATABASE_URL)
  url.pathname = '/verify'
  await run('pg_restore', ['--no-owner', '--no-acl', '--exit-on-error', '--dbname=verify', output], {
    env: {
      ...process.env,
      PGHOST: url.hostname,
      PGUSER: url.username,
      PGPORT: url.port,
      PGPASSWORD: url.password,
    },
  })
  const restored = clusterDb.getPgClient('verify')
  await restored.connect()
  try {
    const { rows } = await restored.query("select email from accounts where role='admin'")
    assert.equal(rows[0].email, process.env.ADMIN_EMAIL)
    assert.deepEqual(
      (await restored.query('select count(*) from sources')).rows[0],
      await one('select count(*) from sources'),
    )
    console.log('Real pg_dump → authenticated encryption → decrypt → pg_restore into a new database passed')
  } finally {
    await restored.end()
  }
} finally {
  await pool().end()
  await clusterDb.stop()
}
