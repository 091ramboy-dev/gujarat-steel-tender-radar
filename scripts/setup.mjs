import { initialize, pool } from '../lib/db.mjs'
import { provisionRuntime } from './runtime-role.mjs'
await initialize()
if (process.env.RADAR_DB_PASSWORD) await provisionRuntime(process.env.RADAR_DB_PASSWORD)
console.log('Workspace initialized')
await pool().end()
