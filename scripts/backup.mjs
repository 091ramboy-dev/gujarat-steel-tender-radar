import 'dotenv/config'
import { createReadStream, createWriteStream } from 'node:fs'
import { open, mkdir, stat, rename, appendFile, unlink } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { istDay } from '../lib/core.mjs'
const key = Buffer.from(process.env.BACKUP_KEY || '', 'hex')
if (key.length !== 32) throw Error('Provide a unique 32-byte BACKUP_KEY as hex')
const dir = process.env.BACKUP_DIR || '.runtime/backups'
async function backup() {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const name = resolve(dir, 'radar-' + istDay(Date.now()) + '.dump.enc')
  if (await stat(name).catch(() => null)) return
  const part = name + '.' + process.pid + '.part'
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key, iv)
  const output = createWriteStream(part, { mode: 0o600 })
  output.write(iv)
  if (!process.env.DATABASE_URL) throw Error('DATABASE_URL required')
  const connection = new URL(process.env.DATABASE_URL)
  const env = {
    ...process.env,
    PGDATABASE: decodeURIComponent(connection.pathname.slice(1)),
    PGHOST: connection.hostname,
    PGPORT: connection.port || '5432',
    PGUSER: decodeURIComponent(connection.username),
    PGPASSWORD: decodeURIComponent(connection.password),
  }
  for (const [k, v] of connection.searchParams)
    if (['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'channel_binding'].includes(k))
      env['PG' + k.toUpperCase()] = v
  delete env.BACKUP_KEY
  delete env.DATABASE_URL
  const dump = spawn('pg_dump', ['--format=custom', '--no-owner', '--no-acl'], {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const [[code]] = await Promise.all([once(dump, 'close'), pipeline(dump.stdout, cipher, output)])
  if (code !== 0) {
    await unlink(part)
    throw Error('pg_dump failed')
  }
  await appendFile(part, cipher.getAuthTag())
  await rename(part, name)
  console.log('Snapshot encrypted', name)
}
async function decrypt(src, dest) {
  const input = await open(src, 'r')
  const { size } = await input.stat()
  const iv = Buffer.alloc(12),
    tag = Buffer.alloc(16)
  await input.read(iv, 0, 12, 0)
  await input.read(tag, 0, 16, size - 16)
  await input.close()
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  if (await stat(dest).catch(() => null)) throw Error('Use a new output filename')
  const part = dest + '.' + randomBytes(8).toString('hex') + '.part'
  try {
    await pipeline(
      createReadStream(src, { start: 12, end: size - 17 }),
      decipher,
      createWriteStream(part, { mode: 0o600, flags: 'wx' }),
    )
    await rename(part, dest)
  } catch (e) {
    await unlink(part).catch(() => {})
    throw e
  }
}
if (process.argv[2] === '--decrypt') await decrypt(process.argv[3], process.argv[4])
else
  do {
    await backup()
    if (!process.argv.includes('--daily')) break
    await wait(3600000)
  } while (true)
