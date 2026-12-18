import EmbeddedPostgres from 'embedded-postgres'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { random } from '../lib/db.mjs'
export async function cluster(name, port, live = false) {
  const root = resolve('.runtime', name)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (!existsSync(root + '/key')) writeFileSync(root + '/key', random(), { mode: 0o600 })
  const key = readFileSync(root + '/key', 'utf8')
  const pg = new EmbeddedPostgres({
    databaseDir: root + '/db',
    postgresFlags: ['-h', '127.0.0.1', '-k', root],
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    autoRehydrateSymlinks: true,
    user: 'postgres',
    password: key,
    authMethod: 'scram-sha-256',
    port,
    onLog: () => {},
  })
  if (!existsSync(root + '/db/PG_VERSION')) await pg.initialise()
  await pg.start()
  Object.assign(process.env, {
    DATABASE_URL: 'postgres://postgres:' + key + '@127.0.0.1:' + port + '/postgres',
    RADAR_KEY: live ? localKey(root + '/vault') : key,
    ...(live
      ? {}
      : {
          ADMIN_EMAIL: 'tester@aarti.invalid',
          ADMIN_PASSWORD: random(),
          ADMIN_NAME: 'Aarti Admin',
          INTEGRATION_SECRETS: '',
        }),
  })
  return pg
}
export function localKey(path) {
  if (!existsSync(path)) writeFileSync(path, random(), { mode: 0o600, flag: 'wx' })
  const key = readFileSync(path, 'utf8')
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid key file')
  return key
}
