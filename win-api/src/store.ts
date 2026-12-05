import fs from 'fs'
import os from 'os'
import path from 'path'
import type { FeedMessage, SessionRecord } from './types'

const DATA_ROOT = process.env.ENSEMBLE_WIN_DATA_DIR || path.join(os.homedir(), '.ensemble-win')
const SESSIONS_FILE = path.join(DATA_ROOT, 'sessions.json')
const FEEDS_DIR = path.join(DATA_ROOT, 'feeds')

function ensureDirs(): void {
  if (!fs.existsSync(DATA_ROOT)) fs.mkdirSync(DATA_ROOT, { recursive: true })
  if (!fs.existsSync(FEEDS_DIR)) fs.mkdirSync(FEEDS_DIR, { recursive: true })
}

export function loadSessions(): SessionRecord[] {
  ensureDirs()
  if (!fs.existsSync(SESSIONS_FILE)) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf-8'))
    return Array.isArray(parsed) ? (parsed as SessionRecord[]) : []
  } catch {
    return []
  }
}

export function saveSessions(sessions: SessionRecord[]): void {
  ensureDirs()
  const tmp = `${SESSIONS_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(sessions, null, 2), 'utf-8')
  fs.renameSync(tmp, SESSIONS_FILE)
}

export function getSession(id: string): SessionRecord | undefined {
  return loadSessions().find(s => s.id === id)
}

export function upsertSession(record: SessionRecord): SessionRecord {
  const all = loadSessions()
  const idx = all.findIndex(s => s.id === record.id)
  if (idx >= 0) {
    all[idx] = record
  } else {
    all.unshift(record)
  }
  saveSessions(all)
  return record
}

export function updateSession(id: string, patch: Partial<SessionRecord>): SessionRecord | undefined {
  const all = loadSessions()
  const idx = all.findIndex(s => s.id === id)
  if (idx === -1) return undefined
  all[idx] = { ...all[idx], ...patch, updatedAt: new Date().toISOString() }
  saveSessions(all)
  return all[idx]
}

export function removeSession(id: string): boolean {
  const all = loadSessions()
  const filtered = all.filter(s => s.id !== id)
  if (filtered.length === all.length) return false
  saveSessions(filtered)
  const feedPath = getFeedPath(id)
  if (fs.existsSync(feedPath)) {
    try { fs.unlinkSync(feedPath) } catch {}
  }
  return true
}

export function getFeedPath(sessionId: string): string {
  ensureDirs()
  return path.join(FEEDS_DIR, `${sessionId}.jsonl`)
}

export function appendFeedMessage(msg: FeedMessage): void {
  const feedPath = getFeedPath(msg.sessionId)
  fs.appendFileSync(feedPath, JSON.stringify(msg) + '\n', 'utf-8')
}

export function getFeedMessages(sessionId: string, since?: string): FeedMessage[] {
  const feedPath = getFeedPath(sessionId)
  if (!fs.existsSync(feedPath)) return []
  const lines = fs.readFileSync(feedPath, 'utf-8').split(/\r?\n/).filter(Boolean)
  const out: FeedMessage[] = []
  for (const line of lines) {
    try {
      const m = JSON.parse(line) as FeedMessage
      if (since && m.timestamp <= since) continue
      out.push(m)
    } catch {}
  }
  return out
}

export function clearFeedMessages(sessionId: string): void {
  const feedPath = getFeedPath(sessionId)
  if (fs.existsSync(feedPath)) {
    fs.writeFileSync(feedPath, '', 'utf-8')
  }
}
