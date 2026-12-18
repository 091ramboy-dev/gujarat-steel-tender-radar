import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { cluster } from '../scripts/local.mjs'

// Never reuse an earlier test run's database or take a cleanup path from the environment.
export async function testDatabase(port) {
  await mkdir('.runtime', { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(resolve('.runtime', 'isolated-'))
  const db = await cluster(dir, port)
  return {
    db,
    dir,
    async stop() {
      await db.stop()
      if (existsSync(join(dir, 'db', 'postmaster.pid'))) throw new Error('Test PostgreSQL is still running')
      await rm(dir, { recursive: true, force: true })
    },
  }
}
