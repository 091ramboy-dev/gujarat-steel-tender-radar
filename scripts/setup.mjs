import { initialize, pool } from '../lib/db.mjs'
await initialize()
console.log('Workspace initialized')
await pool().end()
