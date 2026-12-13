import http from 'http'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import { config, PUBLIC_DIR } from './config'
import { handleCompatRoute } from './compat'
import { loadModelsCatalog } from './models'
import {
  appendFeedMessage,
  closeStore,
  getSession,
  getStorageBackend,
  initStore,
  loadSessions,
  queryFeedMessages,
  removeDisbandedSessions,
  removeSession,
  updateSession,
  upsertSession,
  UPLOADS_DIR,
} from './store'
import { addSseClient, emitSyncEvent } from './sync'
import {
  buildInitialPrompt,
  checkMacCliAvailability,
  clearSessionContext,
  compactSessionAgents,
  forceKillAgent,
  forceKillSessionAgents,
  getCliFamily,
  getSessionRuntimeStatus,
  interruptAndRunAgentTurn,
  markAgentTurnIdle,
  runAgentTurn,
  startSessionAgents,
} from './runner'
import type { AgentSpec, CreateSessionRequest, SessionRecord } from './types'

const PORT = config.port
const HOST = config.host
const API_KEY = config.apiKey
const CORS_ORIGIN = config.corsOrigin

function buildHeaders(origin?: string, contentType = 'application/json'): Record<string, string> {
  const allowOrigin = CORS_ORIGIN === '*'
    ? (origin || '*')
    : (origin && CORS_ORIGIN.split(',').map(s => s.trim()).includes(origin) ? origin : 'null')

  return {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Api-Key',
    'Vary': 'Origin',
  }
}

function json(res: http.ServerResponse, data: unknown, status = 200, origin?: string): void {
  res.writeHead(status, buildHeaders(origin))
  res.end(JSON.stringify(data))
}

async function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage, maxBytes = 15 * 1024 * 1024): Promise<T> {
  return new Promise((resolve, reject) => {
    let raw = ''
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(new Error('Payload too large'))
        req.destroy()
        return
      }
      raw += chunk.toString('utf-8')
    })
    req.on('end', () => {
      if (!raw.trim()) return resolve({} as T)
      try {
        resolve(JSON.parse(raw) as T)
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function isAuthorized(req: http.IncomingMessage, pathname: string): boolean {
  if (!API_KEY) return true
  if (
    pathname === '/' ||
    pathname === '/api/health' ||
    pathname === '/api/v1/health' ||
    pathname === '/api/internal/say' ||
    pathname.startsWith('/uploads/')
  ) {
    return true
  }
  const auth = req.headers.authorization || ''
  const xKey = (req.headers['x-api-key'] as string) || ''
  const provided = auth.startsWith('Bearer ') ? auth.slice(7).trim() : xKey.trim()
  if (!provided) return false
  const a = Buffer.from(provided, 'utf-8')
  const b = Buffer.from(API_KEY, 'utf-8')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  switch (ext) {
    case '.html': return 'text/html; charset=utf-8'
    case '.js': return 'application/javascript; charset=utf-8'
    case '.css': return 'text/css; charset=utf-8'
    case '.json': return 'application/json; charset=utf-8'
    case '.png': return 'image/png'
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.gif': return 'image/gif'
    case '.webp': return 'image/webp'
    case '.svg': return 'image/svg+xml'
    default: return 'application/octet-stream'
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const pathname = url.pathname
  const method = req.method || 'GET'
  const origin = req.headers.origin

  if (method === 'OPTIONS') {
    res.writeHead(204, buildHeaders(origin))
    res.end()
    return
  }

  if (!isAuthorized(req, pathname)) {
    return json(res, { error: 'Unauthorized' }, 401, origin)
  }

  try {
    // 0. Web Dashboard UI & Uploaded Images
    if (pathname === '/' && method === 'GET') {
      const indexPath = path.join(PUBLIC_DIR, 'index.html')
      if (!fs.existsSync(indexPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('public/index.html not found')
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      fs.createReadStream(indexPath).pipe(res)
      return
    }

    const uploadServeMatch = pathname.match(/^\/uploads\/([^/]+)\/([^/]+)$/)
    if (uploadServeMatch && method === 'GET') {
      const sid = path.basename(decodeURIComponent(uploadServeMatch[1]))
      const fname = path.basename(decodeURIComponent(uploadServeMatch[2]))
      const session = await getSession(sid)
      const attachPath = session?.workingDirectory ? path.join(session.workingDirectory, '.attachments', fname) : ''
      const fallbackPath = path.join(UPLOADS_DIR, sid, fname)
      const filePath = attachPath && fs.existsSync(attachPath) ? attachPath : fallbackPath
      if (!fs.existsSync(filePath)) {
        return json(res, { error: 'File not found' }, 404, origin)
      }
      res.writeHead(200, { 'Content-Type': getMimeType(filePath) })
      fs.createReadStream(filePath).pipe(res)
      return
    }

    // 0b. Compatibility endpoints for the full Web UI (/api/ensemble/*, /api/v1/health)
    if (await handleCompatRoute(req, res, url, method, origin, { json, readJsonBody, idPrefix: 'mac' })) {
      return
    }

    // 1. Health & CLI probe
    if (pathname === '/api/health' && method === 'GET') {
      const clis = checkMacCliAvailability()
      return json(res, {
        status: 'healthy',
        platform: process.platform,
        runtime: 'macos-native',
        storage: getStorageBackend(),
        clis,
        uptimeSeconds: Math.round(process.uptime()),
      }, 200, origin)
    }

    // 1b. Models
    if (pathname === '/api/models' && method === 'GET') {
      return json(res, { models: loadModelsCatalog() }, 200, origin)
    }

    // 2. Internal endpoint called by bin/team-say.cjs
    if (pathname === '/api/internal/say' && method === 'POST') {
      const body = await readJsonBody<{ sessionId?: string; from?: string; to?: string; content?: string }>(req)
      if (!body.sessionId || !body.from || !body.content) {
        return json(res, { error: 'sessionId, from, content are required' }, 400, origin)
      }
      const session = await getSession(body.sessionId)
      if (!session) return json(res, { error: 'Session not found' }, 404, origin)

      const senderEscaped = body.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const rawContent = body.content
        .replace(/\\r\\n/g, '\n')
        .replace(/\\n\\n/g, '\n\n')
        .replace(/\\n(?=\s|[0-9]+\.|[-*#>])/g, '\n')
        .replace(/([.!?:"')\]])\\n/g, '$1\n')
        .replace(new RegExp(`^${senderEscaped}\\s*:\\s*`, 'i'), '')

      const msg = {
        id: uuidv4(),
        sessionId: session.id,
        from: body.from,
        to: body.to || 'team',
        content: rawContent,
        type: 'chat' as const,
        timestamp: new Date().toISOString(),
      }
      await appendFeedMessage(msg)
      emitSyncEvent(session, { event: 'agent_message', data: msg })
      markAgentTurnIdle(session.id, msg.from)

      if (session.status === 'active') {
        const toLower = msg.to.toLowerCase()
        const targets = toLower === 'team' || toLower === 'all'
          ? session.agents.filter(a => a.name.toLowerCase() !== msg.from.toLowerCase())
          : session.agents.filter(a => a.name.toLowerCase() === toLower)

        for (const t of targets) {
          await runAgentTurn(session.id, t.name, `[Team message from ${msg.from}]: ${msg.content}`)
        }
      }
      return json(res, { success: true, message: msg }, 200, origin)
    }

    // 3. List, Create, or Cleanup Sessions
    if (pathname === '/api/sessions/cleanup' && method === 'POST') {
      const removedCount = await removeDisbandedSessions()
      return json(res, { success: true, removedCount }, 200, origin)
    }

    if (pathname === '/api/sessions') {
      if (method === 'GET') {
        return json(res, { sessions: await loadSessions() }, 200, origin)
      }
      if (method === 'POST') {
        const body = await readJsonBody<CreateSessionRequest>(req)
        if (!body.task || !body.task.trim()) {
          return json(res, { error: 'task is required' }, 400, origin)
        }
        const cwd = (body.workingDirectory || '').trim() || process.cwd()
        if (!fs.existsSync(cwd)) {
          return json(res, { error: `workingDirectory does not exist: ${cwd}` }, 400, origin)
        }

        const now = new Date().toISOString()
        const id = (body.id || '').trim() || `mac-${Date.now().toString(36)}`
        const agents: AgentSpec[] = Array.isArray(body.agents) && body.agents.length > 0
          ? body.agents.map((a, idx) => ({
              name: (a.name || (idx === 0 ? 'Lead' : `Worker-${idx}`)).trim(),
              role: (a.role || (idx === 0 ? 'LEAD' : 'WORKER')).trim(),
              model: (a.model || 'gemini-4-hydrogen-medium').trim(),
              cli: a.cli === 'claude' || a.cli === 'agy' ? a.cli : undefined,
              instruction: a.instruction?.trim(),
              status: 'active',
            }))
          : [
              {
                name: 'Lead',
                role: 'LEAD',
                model: 'gemini-4-hydrogen-medium',
                instruction: 'Lập kế hoạch, phân tích và phối hợp thực hiện nhiệm vụ.',
                status: 'active',
              },
              {
                name: 'Worker',
                role: 'WORKER',
                model: 'gemini-4-neon-low',
                instruction: 'Thực thi code, kiểm tra và báo cáo kết quả cho Lead.',
                status: 'active',
              },
            ]

        const record: SessionRecord = {
          id,
          title: body.title?.trim() || undefined,
          externalId: body.externalId,
          task: body.task.trim(),
          notes: body.notes?.trim() || undefined,
          rules: body.rules?.trim() || undefined,
          workingDirectory: path.resolve(cwd),
          status: body.autoStart && agents.length > 0 ? 'active' : 'forming',
          webhookUrl: body.webhookUrl?.trim() || undefined,
          webhookSecret: body.webhookSecret?.trim() || undefined,
          agents,
          createdAt: now,
          updatedAt: now,
        }
        await upsertSession(record)

        if (record.status === 'active') {
          await startSessionAgents(record)
          emitSyncEvent(record, { event: 'session_started', data: { agents: record.agents } })
        }
        return json(res, { session: record }, 201, origin)
      }
    }

    // 4. Session detail / update / delete
    const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/)
    if (sessionMatch) {
      const id = decodeURIComponent(sessionMatch[1])
      const session = await getSession(id)
      if (!session) return json(res, { error: 'Session not found' }, 404, origin)

      if (method === 'GET') {
        return json(res, { session, agentsStatus: getSessionRuntimeStatus(session) }, 200, origin)
      }
      if (method === 'PATCH') {
        const body = await readJsonBody<Partial<SessionRecord>>(req)
        const patch: Partial<SessionRecord> = {}
        if (typeof body.title === 'string') patch.title = body.title.trim() || undefined
        if (typeof body.task === 'string' && body.task.trim()) patch.task = body.task.trim()
        if (typeof body.notes === 'string') patch.notes = body.notes.trim() || undefined
        if (typeof body.rules === 'string') patch.rules = body.rules.trim() || undefined
        if (typeof body.webhookUrl === 'string') patch.webhookUrl = body.webhookUrl.trim() || undefined
        if (typeof body.workingDirectory === 'string' && fs.existsSync(body.workingDirectory)) {
          patch.workingDirectory = path.resolve(body.workingDirectory)
        }
        const updated = await updateSession(id, patch)
        return json(res, { session: updated }, 200, origin)
      }
      if (method === 'DELETE') {
        forceKillSessionAgents(session)
        await removeSession(id)
        emitSyncEvent(session, { event: 'session_disbanded', data: { deleted: true } })
        return json(res, { success: true, deletedId: id }, 200, origin)
      }
    }

    // 5. Session lifecycle & actions
    const actionMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/(start|disband|reactivate|agents|messages|upload|compact|clear|status|feed|events)$/)
    if (actionMatch) {
      const id = decodeURIComponent(actionMatch[1])
      const action = actionMatch[2]
      const session = await getSession(id)
      if (!session) return json(res, { error: 'Session not found' }, 404, origin)

      if (action === 'start' && method === 'POST') {
        if (session.agents.length === 0) {
          return json(res, { error: 'Add at least 1 agent before starting' }, 400, origin)
        }
        const updated = (await updateSession(id, { status: 'active' }))!
        await startSessionAgents(updated)
        emitSyncEvent(updated, { event: 'session_started', data: { agents: updated.agents } })
        return json(res, { session: updated }, 200, origin)
      }

      if (action === 'disband' && method === 'POST') {
        forceKillSessionAgents(session)
        const updated = (await updateSession(id, { status: 'disbanded', disbandedAt: new Date().toISOString() }))!
        emitSyncEvent(updated, { event: 'session_disbanded', data: { status: 'disbanded' } })
        return json(res, { session: updated }, 200, origin)
      }

      if (action === 'reactivate' && method === 'POST') {
        const body = await readJsonBody<{ message?: string }>(req)
        const updated = (await updateSession(id, { status: 'active', disbandedAt: undefined }))!
        const prompt = body.message?.trim() || 'Session reactivated by user. Please continue and report status.'
        for (const ag of updated.agents) {
          await runAgentTurn(updated.id, ag.name, ag.cliSessionId ? prompt : buildInitialPrompt(updated, ag))
        }
        emitSyncEvent(updated, { event: 'session_reactivated', data: { agents: updated.agents } })
        return json(res, { session: updated }, 200, origin)
      }

      if (action === 'agents' && method === 'PUT') {
        const body = await readJsonBody<{ agents?: AgentSpec[] }>(req)
        if (!Array.isArray(body.agents) || body.agents.length === 0) {
          return json(res, { error: 'agents[] cannot be empty' }, 400, origin)
        }
        const prevMap = new Map(session.agents.map(a => [a.name.toLowerCase(), a]))
        const nextAgents: AgentSpec[] = body.agents.map((a, idx) => {
          const name = (a.name || (idx === 0 ? 'Lead' : `Worker-${idx}`)).trim()
          const nextCli = a.cli === 'claude' || a.cli === 'agy' ? a.cli : undefined
          const prev = prevMap.get(name.toLowerCase())
          const sameFamily = prev && getCliFamily(prev.model, prev.cli) === getCliFamily(a.model, nextCli)
          return {
            name,
            role: (a.role || 'WORKER').trim(),
            model: a.model.trim(),
            cli: nextCli,
            instruction: a.instruction?.trim(),
            cliSessionId: sameFamily ? prev.cliSessionId : undefined,
            status: 'active',
          }
        })

        const nextNames = new Set(nextAgents.map(a => a.name.toLowerCase()))
        for (const prev of session.agents) {
          const next = nextAgents.find(a => a.name.toLowerCase() === prev.name.toLowerCase())
          if (!nextNames.has(prev.name.toLowerCase()) || (next && getCliFamily(prev.model, prev.cli) !== getCliFamily(next.model, next.cli))) {
            forceKillAgent(id, prev.name)
          }
        }

        const updated = (await updateSession(id, { agents: nextAgents }))!
        if (updated.status === 'active') {
          for (const ag of updated.agents) {
            const prev = prevMap.get(ag.name.toLowerCase())
            if (!prev) {
              await runAgentTurn(id, ag.name, buildInitialPrompt(updated, ag))
            } else if (prev.model !== ag.model) {
              await runAgentTurn(id, ag.name, `Model switched to ${ag.model}. Please acknowledge and continue your task.`)
            }
          }
        }
        emitSyncEvent(updated, { event: 'agents_updated', data: { agents: updated.agents } })
        return json(res, { session: updated }, 200, origin)
      }

      if (action === 'upload' && method === 'POST') {
        const body = await readJsonBody<{ filename?: string; dataUrl?: string }>(req)
        if (!body.dataUrl || !body.dataUrl.startsWith('data:')) {
          return json(res, { error: 'dataUrl (base64 data URL) is required' }, 400, origin)
        }
        const match = body.dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/)
        if (!match) {
          return json(res, { error: 'Only base64 image data URLs are supported' }, 400, origin)
        }
        const ext = match[1].toLowerCase().replace('jpeg', 'jpg')
        const rawBase = (body.filename || 'image').replace(/[^a-zA-Z0-9._-]/g, '_')
        const baseName = path.basename(rawBase, path.extname(rawBase)) || 'image'
        const safeName = `${Date.now()}-${baseName}.${ext}`

        const baseDir = session.workingDirectory && fs.existsSync(session.workingDirectory)
          ? path.join(session.workingDirectory, '.attachments')
          : path.join(UPLOADS_DIR, path.basename(id))
        if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true })
        const filePath = path.join(baseDir, safeName)
        fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'))

        const urlPath = `/uploads/${encodeURIComponent(id)}/${encodeURIComponent(safeName)}`
        return json(res, { success: true, filePath, urlPath, filename: safeName }, 201, origin)
      }

      if (action === 'messages' && method === 'POST') {
        const body = await readJsonBody<{ content?: string; to?: string; attachments?: string[]; attachmentUrls?: string[]; interrupt?: boolean }>(req)
        const content = (body.content || '').trim()
        const attachments = Array.isArray(body.attachments) ? body.attachments.filter(Boolean) : []
        const attachmentUrls = Array.isArray(body.attachmentUrls) ? body.attachmentUrls.filter(Boolean) : []
        if (!content && attachments.length === 0) {
          return json(res, { error: 'content or attachments is required' }, 400, origin)
        }
        const to = (body.to || 'team').trim()

        const msg = {
          id: uuidv4(),
          sessionId: id,
          from: 'user',
          to,
          content: content || '(Đã gửi ảnh đính kèm)',
          type: 'chat' as const,
          attachments: attachmentUrls.length > 0 ? attachmentUrls : undefined,
          timestamp: new Date().toISOString(),
        }
        await appendFeedMessage(msg)
        emitSyncEvent(session, { event: 'agent_message', data: msg })

        if (session.status === 'active') {
          const toLower = to.toLowerCase()
          const targets = toLower === 'team' || toLower === 'all'
            ? session.agents
            : session.agents.filter(a => a.name.toLowerCase() === toLower)
          const attachNote = attachments.length > 0
            ? `\n[Attached image file(s) on macOS - read them directly]: ${attachments.join(', ')}`
            : ''
          for (const t of targets) {
            const turnPrompt = `[User instruction]: ${msg.content}${attachNote}`
            if (body.interrupt) {
              await interruptAndRunAgentTurn(id, t.name, turnPrompt)
            } else {
              await runAgentTurn(id, t.name, turnPrompt)
            }
          }
        }
        return json(res, { success: true, message: msg }, 200, origin)
      }

      if (action === 'compact' && method === 'POST') {
        const compacted = await compactSessionAgents(session)
        return json(res, { success: true, compacted }, 200, origin)
      }

      if (action === 'clear' && method === 'POST') {
        await clearSessionContext(session)
        return json(res, { success: true }, 200, origin)
      }

      if (action === 'status' && method === 'GET') {
        return json(res, {
          sessionId: session.id,
          status: session.status,
          agents: getSessionRuntimeStatus(session),
        }, 200, origin)
      }

      if (action === 'feed' && method === 'GET') {
        const since = url.searchParams.get('since') || undefined
        const before = url.searchParams.get('before') || undefined
        const limitParam = Number(url.searchParams.get('limit'))
        const pageParam = Number(url.searchParams.get('page'))
        const orderParam = url.searchParams.get('order')

        const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : undefined
        const page = Number.isFinite(pageParam) && pageParam >= 1 ? pageParam : undefined
        const order = orderParam === 'asc' || orderParam === 'desc' ? orderParam : undefined

        const result = await queryFeedMessages(id, { since, before, limit, page, order })
        return json(res, result, 200, origin)
      }

      if (action === 'events' && method === 'GET') {
        res.writeHead(200, {
          ...buildHeaders(origin, 'text/event-stream'),
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        })
        res.write(`event: connected\ndata: ${JSON.stringify({ sessionId: id, status: session.status })}\n\n`)
        addSseClient(id, res)
        return
      }
    }

    return json(res, { error: 'Not Found' }, 404, origin)
  } catch (err) {
    console.error('[mac] Error:', err)
    return json(res, { error: (err as Error).message || 'Internal Server Error' }, 500, origin)
  }
})

async function main(): Promise<void> {
  const storage = await initStore()
  server.listen(PORT, HOST, () => {
    console.log(`[Ensemble Mac] Web UI & API running at http://${HOST}:${PORT}`)
    console.log(`[Ensemble Mac] Storage (${storage.backend}): ${storage.detail}`)
  })
}

const shutdown = async () => {
  await closeStore()
  process.exit(0)
}
process.on('SIGINT', () => { void shutdown() })
process.on('SIGTERM', () => { void shutdown() })

main().catch((err) => {
  console.error('[Ensemble Mac] Startup failed:', err)
  process.exit(1)
})
