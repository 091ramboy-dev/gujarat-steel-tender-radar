import pg from 'pg'
import { currentUser, RequestError } from './security.mjs'

// One dedicated LISTEN connection per web process. Payloads are scope markers only.
// PostgreSQL releases NOTIFY on commit and collapses duplicate markers in a transaction.
async function openBus() {
  if (globalThis.radarLiveBus) return globalThis.radarLiveBus
  const clients = new Set()
  const db = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
    keepAlive: true,
  })
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    globalThis.radarLiveBus = null
    for (const notify of clients) notify('offline')
    db.end().catch(() => {})
  }
  const ready = (async () => {
    db.on('error', stop)
    db.on('end', stop)
    db.on('notification', (m) => {
      for (const notify of clients) notify(m.payload)
    })
    try {
      await db.connect()
      await db.query('listen radar_live')
      return { clients, stop }
    } catch (err) {
      stop()
      throw err
    }
  })()
  globalThis.radarLiveBus = ready
  return ready
}
export function resetBus() {
  return globalThis.radarLiveBus?.then((bus) => bus.stop())
}
export async function stream(req, user, token) {
  const { clients, stop } = await openBus()
  if (clients.size >= 400) throw new RequestError('Live connections busy', 503)
  const encoder = new TextEncoder()
  let cleanup
  const body = new ReadableStream({
    start(controller) {
      let closed = false,
        timer,
        running = false
      const close = () => {
        if (closed) return
        closed = true
        clearInterval(timer)
        clients.delete(notify)
        req.signal.removeEventListener('abort', close)
        try {
          controller.close()
        } catch {}
        if (!clients.size)
          setTimeout(() => {
            if (!clients.size) stop()
          }, 15000).unref()
      }
      cleanup = close
      function emit(event) {
        if (closed) return
        if (controller.desiredSize < -10) return close()
        try {
          controller.enqueue(encoder.encode('event: ' + event + '\ndata: 1\n\n'))
        } catch {
          close()
        }
      }
      const notify = (key) => {
        if (key === 'offline') return close()
        if (key === 'end:' + user.session) {
          emit('revoked')
          return close()
        }
        if (
          key === 'sync:' + user.session ||
          key === 'public' ||
          (key === 'staff' && user.role !== 'viewer') ||
          (key === 'admin' && user.role === 'admin')
        )
          emit('changed')
      }
      clients.add(notify)
      req.signal.addEventListener('abort', close, { once: true })
      if (req.signal.aborted) return close()
      const check = async () => {
        if (running || closed) return
        running = true
        try {
          const current = await currentUser(token)
          if (!current || current.role !== user.role) {
            emit('revoked')
            close()
          } else emit('pulse')
        } catch {
          close()
        } finally {
          running = false
        }
      }
      timer = setInterval(check, 20000)
      timer.unref()
      emit('ready')
      check()
    },
    cancel() {
      cleanup?.()
    },
  })
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'private, no-store, no-transform',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
