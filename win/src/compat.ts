import fs from 'fs'
import type http from 'http'
import os from 'os'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import {
  buildClearSessionCookie,
  buildSessionCookie,
  changePassword,
  createSessionToken,
  createUser,
  deleteUser,
  ensureAuthInitialized,
  listUsers,
  verifyCredentials,
  verifySessionToken,
} from './auth'
import { loadModelsCatalog, saveModelsCatalog, type ModelPreset } from './models'
import {
  buildInitialPrompt,
  clearSessionContext,
  compactSessionAgents,
  forceKillAgent,
  forceKillSessionAgents,
  getCliFamily,
  getSessionRuntimeStatus,
  interruptAndRunAgentTurn,
  runAgentTurn,
  startSessionAgents,
} from './runner'
import {
  appendFeedMessage,
  getFeedMessages,
  getSession,
  getStorageBackend,
  loadSessions,
  queryFeedMessages,
  removeDisbandedSessions,
  removeSession,
  updateSession,
  upsertSession,
  UPLOADS_DIR,
} from './store'
import { emitSyncEvent } from './sync'
import type { AgentSpec, SessionRecord } from './types'

const currentRoles: Record<string, string> = {
  lead: 'gemini-4-hydrogen-medium',
  worker: 'gemini-4-neon-low',
  reviewer: 'gemini-4-neon-medium',
}

function toTeamView(s: SessionRecord) {
  return {
    ...s,
    name: s.title || s.task,
    description: s.task,
    agents: s.agents.map(a => ({ ...a, program: a.model })),
  }
}

function getModelDisplay(modelId: string): string {
  const catalog = loadModelsCatalog()
  const preset = catalog.find(p => p.id.toLowerCase() === (modelId || '').toLowerCase())
  if (preset) return preset.name || preset.label || preset.id
  const prefix = (modelId || '').toLowerCase().startsWith('cc-') ? 'CL' : 'GG'
  return `${prefix} - ${modelId}`
}

export interface CompatHelpers {
  json: (res: http.ServerResponse, data: unknown, status?: number, origin?: string) => void
  readJsonBody: <T = Record<string, unknown>>(req: http.IncomingMessage) => Promise<T>
  idPrefix: string
}

export async function handleCompatRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  method: string,
  origin: string | undefined,
  helpers: CompatHelpers,
): Promise<boolean> {
  const { pathname } = url
  const { json, readJsonBody, idPrefix } = helpers

  // Auth endpoints
  if (pathname === '/api/auth/me' && method === 'GET') {
    ensureAuthInitialized()
    const user = verifySessionToken(req)
    if (!user) {
      json(res, { authenticated: false }, 200, origin)
      return true
    }
    json(res, { authenticated: true, user }, 200, origin)
    return true
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    ensureAuthInitialized()
    const body = await readJsonBody<{ username?: string; password?: string }>(req)
    const user = verifyCredentials(body.username || '', body.password || '')
    if (!user) {
      json(res, { error: 'Sai tên đăng nhập hoặc mật khẩu' }, 401, origin)
      return true
    }
    const token = createSessionToken(user)
    res.setHeader('Set-Cookie', buildSessionCookie(token))
    json(res, { success: true, user }, 200, origin)
    return true
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    res.setHeader('Set-Cookie', buildClearSessionCookie())
    json(res, { success: true }, 200, origin)
    return true
  }

  if (pathname === '/api/auth/change-password' && method === 'POST') {
    const sessionUser = verifySessionToken(req)
    if (!sessionUser) {
      json(res, { error: 'Unauthorized' }, 401, origin)
      return true
    }
    const body = await readJsonBody<{ oldPassword?: string; newPassword?: string }>(req)
    const result = changePassword(sessionUser.username, body.oldPassword || '', body.newPassword || '')
    if (!result.ok) {
      json(res, { error: result.error }, 400, origin)
      return true
    }
    json(res, { success: true }, 200, origin)
    return true
  }

  if (pathname === '/api/auth/users') {
    const sessionUser = verifySessionToken(req)
    if (!sessionUser) {
      json(res, { error: 'Unauthorized' }, 401, origin)
      return true
    }
    if (sessionUser.role !== 'admin') {
      json(res, { error: 'Chỉ admin mới có quyền quản lý user' }, 403, origin)
      return true
    }
    if (method === 'GET') {
      json(res, { users: listUsers() }, 200, origin)
      return true
    }
    if (method === 'POST') {
      const body = await readJsonBody<{ username?: string; password?: string; role?: string }>(req)
      const result = createUser(body.username || '', body.password || '', body.role === 'admin' ? 'admin' : 'user')
      if (!result.ok) {
        json(res, { error: result.error }, 400, origin)
        return true
      }
      json(res, { success: true, users: listUsers() }, 201, origin)
      return true
    }
  }

  const userDeleteMatch = pathname.match(/^\/api\/auth\/users\/([^/]+)$/)
  if (userDeleteMatch && method === 'DELETE') {
    const sessionUser = verifySessionToken(req)
    if (!sessionUser) {
      json(res, { error: 'Unauthorized' }, 401, origin)
      return true
    }
    if (sessionUser.role !== 'admin') {
      json(res, { error: 'Chỉ admin mới có quyền quản lý user' }, 403, origin)
      return true
    }
    const result = deleteUser(decodeURIComponent(userDeleteMatch[1]), sessionUser.username)
    if (!result.ok) {
      json(res, { error: result.error }, 400, origin)
      return true
    }
    json(res, { success: true, users: listUsers() }, 200, origin)
    return true
  }

  // Folder Picker: GET /api/fs/list?path=...
  if (pathname === '/api/fs/list' && method === 'GET') {
    const homeDir = os.homedir()
    const defaultDir = fs.existsSync('D:\\Projects') ? 'D:\\Projects' : homeDir
    let requested = (url.searchParams.get('path') || '').trim() || defaultDir
    const wslMatch = requested.match(/^\/mnt\/([a-zA-Z])\/(.*)$/)
    if (wslMatch) {
      requested = `${wslMatch[1].toUpperCase()}:\\${wslMatch[2].replace(/\//g, '\\')}`
    }
    let targetPath = path.resolve(requested)
    if (!fs.existsSync(targetPath)) {
      targetPath = path.resolve(defaultDir)
    }
    try {
      const entries = fs.readdirSync(targetPath, { withFileTypes: true })
      const dirs = entries
        .filter(d => d.isDirectory() && !d.name.startsWith('.'))
        .map(d => ({ name: d.name, path: path.join(targetPath, d.name) }))
        .sort((a, b) => a.name.localeCompare(b.name))
      const parent = path.dirname(targetPath)
      const parentPath = parent === targetPath ? null : parent
      const roots = [
        { label: 'Projects (D:)', path: 'D:\\Projects' },
        { label: 'Ổ D:', path: 'D:\\' },
        { label: 'Ổ C:', path: 'C:\\' },
        { label: 'Home (~)', path: homeDir },
      ].filter(r => fs.existsSync(r.path))
      json(res, { currentPath: targetPath, parentPath, dirs, roots }, 200, origin)
    } catch {
      json(res, { error: 'Không thể đọc thư mục này' }, 403, origin)
    }
    return true
  }

  if (pathname === '/api/v1/health' && method === 'GET') {
    json(res, {
      status: 'healthy',
      version: '1.0.0',
      storage: getStorageBackend(),
      uptimeSeconds: Math.round(process.uptime()),
    }, 200, origin)
    return true
  }

  if (pathname === '/api/ensemble/agents' && method === 'GET') {
    json(res, { agents: loadModelsCatalog() }, 200, origin)
    return true
  }

  if (pathname === '/api/ensemble/model-config') {
    if (method === 'GET') {
      json(res, { availableModels: loadModelsCatalog(), roles: currentRoles, exhaustedModels: [] }, 200, origin)
      return true
    }
    if (method === 'POST') {
      const body = await readJsonBody<{
        roles?: Record<string, string>
        lead?: string
        worker?: string
        reviewer?: string
        addModel?: Partial<ModelPreset>
        updateModel?: Partial<ModelPreset> & { originalId?: string }
        deleteModelId?: string
        importModels?: ModelPreset[]
      }>(req)

      let catalog = loadModelsCatalog()
      if (body.addModel?.id && body.addModel?.name) {
        const cli = body.addModel.id.toLowerCase().startsWith('cc-') ? 'claude' : 'agy'
        catalog = [...catalog.filter(m => m.id !== body.addModel!.id), { ...body.addModel, cli } as ModelPreset]
        saveModelsCatalog(catalog)
      }
      if (body.updateModel?.id) {
        const targetId = body.updateModel.originalId || body.updateModel.id
        catalog = catalog.map(m => (m.id === targetId ? { ...m, ...body.updateModel } as ModelPreset : m))
        saveModelsCatalog(catalog)
      }
      if (body.deleteModelId) {
        catalog = catalog.filter(m => m.id !== body.deleteModelId)
        saveModelsCatalog(catalog)
      }
      if (Array.isArray(body.importModels) && body.importModels.length > 0) {
        catalog = body.importModels
        saveModelsCatalog(catalog)
      }

      if (body.roles) Object.assign(currentRoles, body.roles)
      if (body.lead) currentRoles.lead = body.lead
      if (body.worker) currentRoles.worker = body.worker
      if (body.reviewer) currentRoles.reviewer = body.reviewer
      json(res, { success: true, roles: currentRoles, availableModels: catalog, exhaustedModels: [] }, 200, origin)
      return true
    }
  }

  if (pathname === '/api/ensemble/teams/purge-completed' && method === 'POST') {
    const deletedCount = await removeDisbandedSessions()
    json(res, { success: true, deletedCount }, 200, origin)
    return true
  }

  if (pathname === '/api/ensemble/teams') {
    if (method === 'GET') {
      const sessions = await loadSessions()
      json(res, { teams: sessions.map(toTeamView) }, 200, origin)
      return true
    }
    if (method === 'POST') {
      const body = await readJsonBody<{
        description?: string
        task?: string
        title?: string
        notes?: string
        rules?: string
        workingDirectory?: string
        forming?: boolean
        noAutoAgents?: boolean
        agents?: AgentSpec[]
      }>(req)
      const task = (body.description || body.task || '').trim()
      if (!task) {
        json(res, { error: 'description/task is required' }, 400, origin)
        return true
      }
      const cwd = (body.workingDirectory || '').trim() || process.cwd()
      if (!fs.existsSync(cwd)) {
        json(res, { error: `workingDirectory does not exist: ${cwd}` }, 400, origin)
        return true
      }

      const now = new Date().toISOString()
      const id = `${idPrefix}-${Date.now().toString(36)}`
      const rawAgents = Array.isArray(body.agents) ? body.agents : []
      const agents: AgentSpec[] = rawAgents.map((a, idx) => ({
        name: (a.name || (idx === 0 ? 'Lead' : `Worker-${idx}`)).trim(),
        role: (a.role || (idx === 0 ? 'LEAD' : 'WORKER')).trim(),
        model: (a.model || currentRoles.lead).trim(),
        cli: a.cli === 'claude' || a.cli === 'agy' ? a.cli : undefined,
        instruction: a.instruction?.trim(),
        status: 'active',
      }))

      const shouldStart = !body.forming && !body.noAutoAgents && agents.length > 0
      const record: SessionRecord = {
        id,
        title: body.title?.trim() || undefined,
        task,
        notes: body.notes?.trim() || undefined,
        rules: body.rules?.trim() || undefined,
        workingDirectory: path.resolve(cwd),
        status: shouldStart ? 'active' : 'forming',
        agents,
        createdAt: now,
        updatedAt: now,
      }
      await upsertSession(record)
      if (shouldStart) {
        await startSessionAgents(record)
        emitSyncEvent(record, { event: 'session_started', data: { agents: record.agents } })
      }
      json(res, { success: true, team: toTeamView(record) }, 201, origin)
      return true
    }
  }

  const teamMatch = pathname.match(/^\/api\/ensemble\/teams\/([^/]+)$/)
  if (teamMatch) {
    const id = decodeURIComponent(teamMatch[1])
    const session = await getSession(id)
    if (!session) {
      json(res, { error: 'Team not found' }, 404, origin)
      return true
    }

    if (method === 'GET') {
      json(res, { team: toTeamView(session) }, 200, origin)
      return true
    }
    if (method === 'PATCH') {
      const body = await readJsonBody<{ description?: string; task?: string; title?: string; notes?: string; rules?: string; workingDirectory?: string }>(req)
      const patch: Partial<SessionRecord> = {}
      const nextTask = (body.description || body.task || '').trim()
      if (nextTask) patch.task = nextTask
      if (typeof body.title === 'string') patch.title = body.title.trim() || undefined
      if (typeof body.notes === 'string') patch.notes = body.notes.trim() || undefined
      if (typeof body.rules === 'string') patch.rules = body.rules.trim() || undefined
      if (typeof body.workingDirectory === 'string' && fs.existsSync(body.workingDirectory)) {
        patch.workingDirectory = path.resolve(body.workingDirectory)
      }
      const updated = await updateSession(id, patch)
      json(res, { success: true, team: updated ? toTeamView(updated) : toTeamView(session) }, 200, origin)
      return true
    }
    if (method === 'POST') {
      const body = await readJsonBody<{ content?: string; to?: string; from?: string; interrupt?: boolean }>(req)
      const content = (body.content || '').trim()
      if (!content) {
        json(res, { error: 'content is required' }, 400, origin)
        return true
      }
      const to = (body.to || 'team').trim()
      const msg = {
        id: uuidv4(),
        sessionId: id,
        from: body.from || 'user',
        to,
        content,
        type: 'chat' as const,
        timestamp: new Date().toISOString(),
      }
      await appendFeedMessage(msg)
      emitSyncEvent(session, { event: 'agent_message', data: msg })

      if (session.status === 'active') {
        const toLower = to.toLowerCase()
        const targets = toLower === 'team' || toLower === 'all'
          ? session.agents
          : session.agents.filter(a => a.name.toLowerCase() === toLower)
        for (const t of targets) {
          if (body.interrupt) {
            await interruptAndRunAgentTurn(id, t.name, `[User instruction]: ${content}`)
          } else {
            await runAgentTurn(id, t.name, `[User instruction]: ${content}`)
          }
        }
      }
      json(res, { success: true, message: msg }, 200, origin)
      return true
    }
  }

  const teamActionMatch = pathname.match(/^\/api\/ensemble\/teams\/([^/]+)\/(start|disband|reactivate|rename|delete|compact|clear|agents-status|agents|feed|upload-image)$/)
  if (teamActionMatch) {
    const id = decodeURIComponent(teamActionMatch[1])
    const action = teamActionMatch[2]
    const session = await getSession(id)
    if (!session) {
      json(res, { error: 'Team not found' }, 404, origin)
      return true
    }

    if (action === 'start' && method === 'POST') {
      const body = await readJsonBody<{ agents?: Array<AgentSpec & { program?: string }> }>(req)
      let agentsToStart = session.agents
      if (Array.isArray(body.agents) && body.agents.length > 0) {
        agentsToStart = body.agents.map((a, idx) => ({
          name: (a.name || (idx === 0 ? 'Lead' : `Worker-${idx}`)).trim(),
          role: (a.role || (idx === 0 ? 'LEAD' : 'WORKER')).trim(),
          model: (a.model || a.program || currentRoles.lead).trim(),
          cli: a.cli === 'claude' || a.cli === 'agy' ? a.cli : undefined,
          instruction: a.instruction?.trim(),
          status: 'active',
        }))
      }
      if (agentsToStart.length === 0) {
        json(res, { error: 'Add at least 1 agent before starting' }, 400, origin)
        return true
      }
      const updated = (await updateSession(id, { status: 'active', agents: agentsToStart }))!
      await startSessionAgents(updated)
      emitSyncEvent(updated, { event: 'session_started', data: { agents: updated.agents } })
      json(res, { success: true, team: toTeamView(updated) }, 200, origin)
      return true
    }

    if (action === 'disband' && method === 'POST') {
      forceKillSessionAgents(session)
      const updated = (await updateSession(id, { status: 'disbanded', disbandedAt: new Date().toISOString() }))!
      emitSyncEvent(updated, { event: 'session_disbanded', data: { status: 'disbanded' } })
      json(res, { success: true, team: toTeamView(updated) }, 200, origin)
      return true
    }

    if (action === 'reactivate' && method === 'POST') {
      const body = await readJsonBody<{ message?: string }>(req)
      const updated = (await updateSession(id, { status: 'active', disbandedAt: undefined }))!
      const prompt = body.message?.trim() || 'Session reactivated by user. Please continue and report status.'
      for (const ag of updated.agents) {
        await runAgentTurn(updated.id, ag.name, ag.cliSessionId ? prompt : buildInitialPrompt(updated, ag))
      }
      emitSyncEvent(updated, { event: 'session_reactivated', data: { agents: updated.agents } })
      json(res, { success: true, team: toTeamView(updated) }, 200, origin)
      return true
    }

    if (action === 'rename' && method === 'POST') {
      const body = await readJsonBody<{
        title?: string
        name?: string
        description?: string
        task?: string
        notes?: string
        rules?: string
        workingDirectory?: string
      }>(req)
      const patch: Partial<SessionRecord> = {}
      const title = (body.title || body.name || '').trim()
      if (title) patch.title = title
      const nextTask = (body.description || body.task || '').trim()
      if (nextTask) patch.task = nextTask
      if (typeof body.notes === 'string') patch.notes = body.notes.trim() || undefined
      if (typeof body.rules === 'string') patch.rules = body.rules.trim() || undefined
      if (typeof body.workingDirectory === 'string' && fs.existsSync(body.workingDirectory.trim())) {
        patch.workingDirectory = path.resolve(body.workingDirectory.trim())
      }
      const updated = (await updateSession(id, patch))!
      json(res, { success: true, team: toTeamView(updated) }, 200, origin)
      return true
    }

    if (action === 'delete' && method === 'POST') {
      forceKillSessionAgents(session)
      await removeSession(id)
      emitSyncEvent(session, { event: 'session_disbanded', data: { deleted: true } })
      json(res, { success: true, deletedId: id }, 200, origin)
      return true
    }

    if (action === 'compact' && method === 'POST') {
      const compacted = await compactSessionAgents(session)
      const notice = {
        id: uuidv4(),
        sessionId: id,
        from: 'system',
        to: 'team',
        content: compacted.length > 0
          ? `🗜️ Đã gửi lệnh nén ngữ cảnh (/compact) tới: ${compacted.join(', ')}`
          : '🗜️ Hiện chưa có Agent nào có ngữ cảnh cần nén.',
        type: 'system' as const,
        timestamp: new Date().toISOString(),
      }
      await appendFeedMessage(notice)
      emitSyncEvent(session, { event: 'agent_message', data: notice })
      json(res, { success: true, compacted }, 200, origin)
      return true
    }

    if (action === 'clear' && method === 'POST') {
      await clearSessionContext(session)
      json(res, { success: true }, 200, origin)
      return true
    }

    if (action === 'agents-status' && method === 'GET') {
      const statuses = getSessionRuntimeStatus(session)
      const recentMsgs = await getFeedMessages(id)
      const agents = statuses.map(st => {
        const spec = session.agents.find(a => a.name.toLowerCase() === st.name.toLowerCase())
        const lastMsg = [...recentMsgs].reverse().find(m => m.from.toLowerCase() === st.name.toLowerCase())
        return {
          ...st,
          alive: st.state !== 'offline',
          modelDisplay: getModelDisplay(st.model),
          instruction: spec?.instruction || '',
          lastMessage: lastMsg ? lastMsg.content.slice(0, 120) : '',
          paneTail: st.logTail.join('\n'),
        }
      })
      json(res, { teamStatus: session.status, agents }, 200, origin)
      return true
    }

    if (action === 'agents' && (method === 'POST' || method === 'PUT')) {
      const body = await readJsonBody<{ agents?: Array<AgentSpec & { program?: string }> }>(req)
      if (!Array.isArray(body.agents) || body.agents.length === 0) {
        json(res, { error: 'agents[] cannot be empty' }, 400, origin)
        return true
      }
      const prevMap = new Map(session.agents.map(a => [a.name.toLowerCase(), a]))
      const nextAgents: AgentSpec[] = body.agents.map((a, idx) => {
        const name = (a.name || (idx === 0 ? 'Lead' : `Worker-${idx}`)).trim()
        const model = (a.model || a.program || currentRoles.worker).trim()
        const nextCli = a.cli === 'claude' || a.cli === 'agy' ? a.cli : undefined
        const prev = prevMap.get(name.toLowerCase())
        const sameFamily = prev && getCliFamily(prev.model, prev.cli) === getCliFamily(model, nextCli)
        return {
          name,
          role: (a.role || 'WORKER').trim(),
          model,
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
        const recentFeed = (await getFeedMessages(id)).slice(-10)
        const feedContext = recentFeed.length > 0
          ? `\n\nRECENT TEAM FEED:\n${recentFeed.map(m => `[${m.from} -> ${m.to}]: ${m.content}`).join('\n')}`
          : ''
        for (const ag of updated.agents) {
          const prev = prevMap.get(ag.name.toLowerCase())
          if (!prev || !ag.cliSessionId) {
            await runAgentTurn(id, ag.name, `${buildInitialPrompt(updated, ag)}${feedContext}`)
          } else if (prev.model !== ag.model) {
            await runAgentTurn(id, ag.name, `Model switched to ${ag.model}. Please acknowledge and continue your task.${feedContext}`)
          }
        }
      }
      emitSyncEvent(updated, { event: 'agents_updated', data: { agents: updated.agents } })
      json(res, { success: true, team: toTeamView(updated) }, 200, origin)
      return true
    }

    if (action === 'feed' && method === 'DELETE') {
      await clearSessionContext(session)
      json(res, { success: true }, 200, origin)
      return true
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
      json(res, result, 200, origin)
      return true
    }

    if (action === 'upload-image' && method === 'POST') {
      const body = await readJsonBody<{ filename?: string; data?: string; dataUrl?: string }>(req)
      const dataUrl = body.data || body.dataUrl
      if (!dataUrl || !dataUrl.startsWith('data:')) {
        json(res, { error: 'data (base64 data URL) is required' }, 400, origin)
        return true
      }
      const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/)
      if (!match) {
        json(res, { error: 'Only base64 image data URLs are supported' }, 400, origin)
        return true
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
      json(res, { success: true, filename: safeName, filePath, url: urlPath, urlPath }, 201, origin)
      return true
    }
  }

  return false
}
