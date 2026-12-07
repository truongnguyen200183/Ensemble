import fs from 'fs'
import path from 'path'
import { MongoClient, type Collection } from 'mongodb'
import { config } from './config'
import type { FeedMessage, FeedQueryOptions, FeedQueryResult, SessionRecord } from './types'

const DATA_ROOT = config.dataDir
const SESSIONS_FILE = path.join(DATA_ROOT, 'sessions.json')
const FEEDS_DIR = path.join(DATA_ROOT, 'feeds')
export const UPLOADS_DIR = path.join(DATA_ROOT, 'uploads')

let mongoClient: MongoClient | null = null
let sessionsCol: Collection<SessionRecord> | null = null
let messagesCol: Collection<FeedMessage> | null = null

function ensureDirs(): void {
  if (!fs.existsSync(DATA_ROOT)) fs.mkdirSync(DATA_ROOT, { recursive: true })
  if (!fs.existsSync(FEEDS_DIR)) fs.mkdirSync(FEEDS_DIR, { recursive: true })
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true })
}

function maskMongoUri(uri: string): string {
  return uri.replace(/\/\/([^:]+):([^@]+)@/, '//$1:***@')
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function getStorageBackend(): 'mongodb' | 'file' {
  return sessionsCol && messagesCol ? 'mongodb' : 'file'
}

export async function initStore(): Promise<{ backend: 'mongodb' | 'file'; detail: string }> {
  ensureDirs()
  if (!config.mongodbUri) {
    return { backend: 'file', detail: DATA_ROOT }
  }

  const client = new MongoClient(config.mongodbUri)
  await client.connect()
  const db = client.db(config.mongodbDb)
  const sCol = db.collection<SessionRecord>('sessions')
  const mCol = db.collection<FeedMessage>('messages')

  await Promise.all([
    sCol.createIndex({ id: 1 }, { unique: true }),
    sCol.createIndex({ createdAt: -1 }),
    mCol.createIndex({ id: 1 }, { unique: true }),
    mCol.createIndex({ sessionId: 1, timestamp: 1 }),
  ])

  mongoClient = client
  sessionsCol = sCol
  messagesCol = mCol

  return { backend: 'mongodb', detail: `${maskMongoUri(config.mongodbUri)} (db: ${config.mongodbDb})` }
}

export async function closeStore(): Promise<void> {
  if (mongoClient) {
    await mongoClient.close()
    mongoClient = null
    sessionsCol = null
    messagesCol = null
  }
}

function loadSessionsFromFile(): SessionRecord[] {
  ensureDirs()
  if (!fs.existsSync(SESSIONS_FILE)) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf-8'))
    return Array.isArray(parsed) ? (parsed as SessionRecord[]) : []
  } catch {
    return []
  }
}

function saveSessionsToFile(sessions: SessionRecord[]): void {
  ensureDirs()
  const tmp = `${SESSIONS_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(sessions, null, 2), 'utf-8')
  fs.renameSync(tmp, SESSIONS_FILE)
}

export function getFeedPath(sessionId: string): string {
  ensureDirs()
  return path.join(FEEDS_DIR, `${sessionId}.jsonl`)
}

export async function loadSessions(): Promise<SessionRecord[]> {
  if (sessionsCol) {
    return sessionsCol.find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).toArray()
  }
  return loadSessionsFromFile()
}

export async function getSession(id: string): Promise<SessionRecord | undefined> {
  if (sessionsCol) {
    const doc = await sessionsCol.findOne({ id }, { projection: { _id: 0 } })
    return doc ?? undefined
  }
  return loadSessionsFromFile().find(s => s.id === id)
}

export async function upsertSession(record: SessionRecord): Promise<SessionRecord> {
  if (sessionsCol) {
    await sessionsCol.replaceOne({ id: record.id }, { ...record }, { upsert: true })
    return record
  }
  const all = loadSessionsFromFile()
  const idx = all.findIndex(s => s.id === record.id)
  if (idx >= 0) all[idx] = record
  else all.unshift(record)
  saveSessionsToFile(all)
  return record
}

export async function updateSession(id: string, patch: Partial<SessionRecord>): Promise<SessionRecord | undefined> {
  const updatedAt = new Date().toISOString()
  if (sessionsCol) {
    const doc = await sessionsCol.findOneAndUpdate(
      { id },
      { $set: { ...patch, updatedAt } },
      { returnDocument: 'after', projection: { _id: 0 } },
    )
    return doc ?? undefined
  }
  const all = loadSessionsFromFile()
  const idx = all.findIndex(s => s.id === id)
  if (idx === -1) return undefined
  all[idx] = { ...all[idx], ...patch, updatedAt }
  saveSessionsToFile(all)
  return all[idx]
}

export async function updateAgentCliSessionId(
  sessionId: string,
  agentName: string,
  cliSessionId: string,
): Promise<void> {
  const updatedAt = new Date().toISOString()
  if (sessionsCol) {
    await sessionsCol.updateOne(
      { id: sessionId },
      { $set: { 'agents.$[ag].cliSessionId': cliSessionId, updatedAt } },
      { arrayFilters: [{ 'ag.name': { $regex: `^${escapeRegex(agentName)}$`, $options: 'i' } }] },
    )
    return
  }
  const all = loadSessionsFromFile()
  const session = all.find(s => s.id === sessionId)
  if (!session) return
  const target = session.agents.find(a => a.name.toLowerCase() === agentName.toLowerCase())
  if (!target) return
  target.cliSessionId = cliSessionId
  session.updatedAt = updatedAt
  saveSessionsToFile(all)
}

export async function removeSession(id: string): Promise<boolean> {
  if (sessionsCol && messagesCol) {
    const res = await sessionsCol.deleteOne({ id })
    await messagesCol.deleteMany({ sessionId: id })
    return res.deletedCount > 0
  }
  const all = loadSessionsFromFile()
  const filtered = all.filter(s => s.id !== id)
  if (filtered.length === all.length) return false
  saveSessionsToFile(filtered)
  const feedPath = getFeedPath(id)
  if (fs.existsSync(feedPath)) {
    try { fs.unlinkSync(feedPath) } catch {}
  }
  return true
}

export async function removeDisbandedSessions(): Promise<number> {
  if (sessionsCol && messagesCol) {
    const old = await sessionsCol.find({ status: { $in: ['disbanded', 'failed'] } }, { projection: { id: 1 } }).toArray()
    const ids = old.map(s => s.id)
    if (ids.length === 0) return 0
    await sessionsCol.deleteMany({ id: { $in: ids } })
    await messagesCol.deleteMany({ sessionId: { $in: ids } })
    return ids.length
  }
  const all = loadSessionsFromFile()
  const toDelete = all.filter(s => s.status === 'disbanded' || s.status === 'failed')
  if (toDelete.length === 0) return 0
  const kept = all.filter(s => s.status !== 'disbanded' && s.status !== 'failed')
  saveSessionsToFile(kept)
  for (const s of toDelete) {
    const fp = getFeedPath(s.id)
    if (fs.existsSync(fp)) {
      try { fs.unlinkSync(fp) } catch {}
    }
  }
  return toDelete.length
}

export async function appendFeedMessage(msg: FeedMessage): Promise<void> {
  if (messagesCol) {
    await messagesCol.insertOne({ ...msg })
    return
  }
  const feedPath = getFeedPath(msg.sessionId)
  fs.appendFileSync(feedPath, JSON.stringify(msg) + '\n', 'utf-8')
}

export async function queryFeedMessages(
  sessionId: string,
  options: FeedQueryOptions = {},
): Promise<FeedQueryResult> {
  const rawLimit = options.limit && options.limit > 0 ? Math.min(Math.floor(options.limit), 500) : undefined
  const isPageMode = typeof options.page === 'number' && options.page >= 1

  const readAllFromFile = (): FeedMessage[] => {
    const feedPath = getFeedPath(sessionId)
    if (!fs.existsSync(feedPath)) return []
    const lines = fs.readFileSync(feedPath, 'utf-8').split(/\r?\n/).filter(Boolean)
    const out: FeedMessage[] = []
    for (const line of lines) {
      try {
        const m = JSON.parse(line) as FeedMessage
        if (options.since && m.timestamp <= options.since) continue
        if (options.before && m.timestamp >= options.before) continue
        out.push(m)
      } catch {}
    }
    return out
  }

  const mongoFilter: Record<string, unknown> = { sessionId }
  if (options.since || options.before) {
    const tsFilter: Record<string, string> = {}
    if (options.since) tsFilter.$gt = options.since
    if (options.before) tsFilter.$lt = options.before
    mongoFilter.timestamp = tsFilter
  }

  if (isPageMode) {
    const page = Math.floor(options.page!)
    const pageSize = rawLimit ?? 50
    const skip = (page - 1) * pageSize
    const sortDir: 1 | -1 = options.order === 'asc' ? 1 : -1

    let total = 0
    let messages: FeedMessage[] = []

    if (messagesCol) {
      ;[total, messages] = await Promise.all([
        messagesCol.countDocuments(mongoFilter),
        messagesCol
          .find(mongoFilter, { projection: { _id: 0 } })
          .sort({ timestamp: sortDir })
          .skip(skip)
          .limit(pageSize)
          .toArray(),
      ])
    } else {
      const all = readAllFromFile().sort((a, b) =>
        sortDir === 1 ? a.timestamp.localeCompare(b.timestamp) : b.timestamp.localeCompare(a.timestamp),
      )
      total = all.length
      messages = all.slice(skip, skip + pageSize)
    }

    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const hasMore = page < totalPages
    return {
      messages,
      hasMore,
      nextCursor: null,
      pagination: { page, limit: pageSize, total, totalPages, hasMore },
    }
  }

  const fetchBackward = Boolean(options.before) || (Boolean(rawLimit) && !options.since && options.order !== 'asc')
  const querySort: 1 | -1 = fetchBackward ? -1 : options.order === 'desc' ? -1 : 1

  let rows: FeedMessage[] = []
  if (messagesCol) {
    const cursor = messagesCol.find(mongoFilter, { projection: { _id: 0 } }).sort({ timestamp: querySort })
    if (rawLimit) cursor.limit(rawLimit + 1)
    rows = await cursor.toArray()
  } else {
    rows = readAllFromFile().sort((a, b) =>
      querySort === 1 ? a.timestamp.localeCompare(b.timestamp) : b.timestamp.localeCompare(a.timestamp),
    )
    if (rawLimit) rows = rows.slice(0, rawLimit + 1)
  }

  const hasMore = Boolean(rawLimit && rows.length > rawLimit)
  if (hasMore && rawLimit) {
    rows = rows.slice(0, rawLimit)
  }

  if (fetchBackward && options.order !== 'desc') {
    rows.reverse()
  }

  let nextCursor: string | null = null
  if (hasMore && rows.length > 0) {
    nextCursor = fetchBackward && options.order !== 'desc'
      ? rows[0].timestamp
      : rows[rows.length - 1].timestamp
  }

  return { messages: rows, hasMore, nextCursor }
}

export async function getFeedMessages(sessionId: string, since?: string, limit?: number): Promise<FeedMessage[]> {
  const res = await queryFeedMessages(sessionId, { since, limit, order: 'asc' })
  return res.messages
}

export async function clearFeedMessages(sessionId: string): Promise<void> {
  if (messagesCol) {
    await messagesCol.deleteMany({ sessionId })
    return
  }
  const feedPath = getFeedPath(sessionId)
  if (fs.existsSync(feedPath)) {
    fs.writeFileSync(feedPath, '', 'utf-8')
  }
}
