import crypto from 'crypto'
import type { ServerResponse } from 'http'
import type { SessionRecord, SyncEvent } from './types'

const sseSubscribers = new Map<string, Set<ServerResponse>>()

export function addSseClient(sessionId: string, res: ServerResponse): void {
  let set = sseSubscribers.get(sessionId)
  if (!set) {
    set = new Set()
    sseSubscribers.set(sessionId, set)
  }
  set.add(res)
  res.on('close', () => {
    set?.delete(res)
    if (set && set.size === 0) sseSubscribers.delete(sessionId)
  })
}

export function emitSyncEvent(session: SessionRecord, event: Omit<SyncEvent, 'sessionId' | 'externalId' | 'timestamp'>): void {
  const payload: SyncEvent = {
    event: event.event,
    sessionId: session.id,
    externalId: session.externalId,
    timestamp: new Date().toISOString(),
    data: event.data,
  }

  // 1. Push to all connected SSE clients for this session
  const clients = sseSubscribers.get(session.id)
  if (clients && clients.size > 0) {
    const frame = `event: ${payload.event}\ndata: ${JSON.stringify(payload)}\n\n`
    for (const res of clients) {
      try {
        res.write(frame)
      } catch {
        clients.delete(res)
      }
    }
  }

  // 2. Push to external Webhook if configured (fire-and-forget)
  if (session.webhookUrl) {
    const body = JSON.stringify(payload)
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Ensemble-Event': payload.event,
    }
    if (session.webhookSecret) {
      headers['X-Ensemble-Signature'] = crypto
        .createHmac('sha256', session.webhookSecret)
        .update(body)
        .digest('hex')
    }
    void fetch(session.webhookUrl, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(8000),
    }).catch((err) => {
      console.warn(`[win-api] Webhook delivery failed (${session.webhookUrl}):`, (err as Error).message)
    })
  }
}
