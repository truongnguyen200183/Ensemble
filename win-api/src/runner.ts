import { spawn, execFileSync, type ChildProcess } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import { v4 as uuidv4 } from 'uuid'
import { appendFeedMessage, clearFeedMessages, getFeedMessages, getSession, updateSession } from './store'
import { emitSyncEvent } from './sync'
import type { AgentRunState, AgentRuntimeSnapshot, AgentSpec, SessionRecord } from './types'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BIN_DIR = path.resolve(__dirname, '..', 'bin')

interface LiveProcess {
  proc: ChildProcess
  state: AgentRunState
  detail: string
  logTail: string[]
  updatedAt: string
  queue: string[]
}

// Key: `${sessionId}::${agentName.toLowerCase()}`
const liveProcesses = new Map<string, LiveProcess>()
const runtimeSnapshots = new Map<string, AgentRuntimeSnapshot>()

function runtimeKey(sessionId: string, agentName: string): string {
  return `${sessionId}::${agentName.toLowerCase()}`
}

export function getCliFamily(model: string, explicitCli?: 'agy' | 'claude'): 'claude' | 'agy' {
  if (explicitCli === 'claude' || explicitCli === 'agy') return explicitCli
  const m = (model || '').trim().toLowerCase()
  if (m.startsWith('cc-') || m === 'claude') return 'claude'
  return 'agy'
}

function resolveCliArgs(model: string, cliSessionId?: string, explicitCli?: 'agy' | 'claude'): { bin: string; args: string[]; envPatch: Record<string, string | undefined> } {
  const family = getCliFamily(model, explicitCli)
  const m = (model || '').trim().toLowerCase()

  if (family === 'claude') {
    let alias = 'sonnet'
    let effort = 'medium'
    const match = m.match(/^cc-(fable|opus|sonnet|haiku)-(low|medium|high)$/)
    if (match) {
      alias = match[1]
      effort = match[2]
    } else if (m.includes('fable')) alias = 'fable'
    else if (m.includes('opus')) alias = 'opus'
    else if (m.includes('haiku')) alias = 'haiku'

    const args = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--dangerously-skip-permissions',
      '--model', alias,
      '--effort', effort,
    ]
    if (cliSessionId) args.push('--resume', cliSessionId)
    return {
      bin: 'claude',
      args,
      envPatch: { ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: undefined },
    }
  }

  // Google Antigravity CLI (agy)
  let agyModel = model || 'gemini-4-hydrogen-medium'
  let agyEffort = ''
  const orchMatch = agyModel.match(/^(gemini-pro-orchestrator(?:-neon)?)-(low|medium|high|xhigh)$/i)
  if (orchMatch) {
    agyModel = orchMatch[1]
    agyEffort = orchMatch[2].toLowerCase()
  }

  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--dangerously-skip-permissions',
    '--model', agyModel,
  ]
  if (agyEffort) args.push('--effort', agyEffort)
  if (cliSessionId) args.push('--resume', cliSessionId)

  return {
    bin: 'agy',
    args,
    envPatch: { GEMINI_API_KEY: undefined, GOOGLE_API_KEY: undefined },
  }
}

export function checkWindowsCliAvailability(): { agy: string | null; claude: string | null } {
  const probe = (cmd: string): string | null => {
    try {
      const finder = process.platform === 'win32' ? 'where.exe' : 'which'
      const out = execFileSync(finder, [cmd], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
      const first = out.split(/\r?\n/).map(s => s.trim()).find(Boolean)
      return first || null
    } catch {
      return null
    }
  }
  return { agy: probe('agy'), claude: probe('claude') }
}

function forceKillPidTree(pid: number | undefined): void {
  if (!pid) return
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    } catch {}
  } else {
    try { process.kill(-pid, 'SIGKILL') } catch {
      try { process.kill(pid, 'SIGKILL') } catch {}
    }
  }
}

function updateSnapshot(session: SessionRecord, agent: AgentSpec, state: AgentRunState, detail: string, pid: number | null, logTail?: string[]): void {
  const key = runtimeKey(session.id, agent.name)
  const prev = runtimeSnapshots.get(key)
  const snap: AgentRuntimeSnapshot = {
    name: agent.name,
    role: agent.role,
    model: agent.model,
    cli: getCliFamily(agent.model, agent.cli),
    state,
    pid,
    cliSessionId: agent.cliSessionId || prev?.cliSessionId || null,
    detail,
    logTail: logTail ?? prev?.logTail ?? [],
    updatedAt: new Date().toISOString(),
  }
  runtimeSnapshots.set(key, snap)
  emitSyncEvent(session, { event: 'agent_status', data: snap })
}

export function buildInitialPrompt(session: SessionRecord, agent: AgentSpec): string {
  const teamSayScript = path.join(BIN_DIR, 'team-say.cjs')
  const teamReadScript = path.join(BIN_DIR, 'team-read.cjs')
  const teammates = session.agents.filter(a => a.name.toLowerCase() !== agent.name.toLowerCase()).map(a => `${a.name} [${a.role}]`)

  return [
    `You are ${agent.name} (${agent.role.toUpperCase()}) in session "${session.id}".`,
    teammates.length > 0 ? `Teammates: ${teammates.join(', ')}` : 'You are working solo in this session.',
    `TASK:\n${session.task}`,
    session.notes ? `TASK NOTES / DESCRIPTION:\n${session.notes}` : '',
    session.rules ? `MANDATORY TASK RULES (MUST OBEY):\n${session.rules}` : '',
    agent.instruction ? `YOUR ROLE ASSIGNMENT (${agent.name}):\n${agent.instruction}` : '',
    `COMMUNICATION COMMANDS (Windows Node.js):`,
    `1. Send message to team/user: node "${teamSayScript}" ${session.id} ${agent.name} team "your markdown message"`,
    `2. Read team feed: node "${teamReadScript}" ${session.id}`,
    `Always report progress and final findings using team-say.cjs.`,
  ].filter(Boolean).join('\n\n')
}

export function runAgentTurn(sessionId: string, agentName: string, prompt: string): boolean {
  const session = getSession(sessionId)
  if (!session || session.status !== 'active') return false
  const agent = session.agents.find(a => a.name.toLowerCase() === agentName.toLowerCase())
  if (!agent) return false

  const key = runtimeKey(sessionId, agent.name)
  const existing = liveProcesses.get(key)
  if (existing) {
    if (prompt.trim() === '/compact' && existing.queue.some(q => q.trim() === '/compact')) {
      return true
    }
    existing.queue.push(prompt)
    return true
  }

  const { bin, args, envPatch } = resolveCliArgs(agent.model, agent.cliSessionId, agent.cli)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ENSEMBLE_WIN_PORT: process.env.ENSEMBLE_WIN_PORT || '23100',
  }
  for (const [k, v] of Object.entries(envPatch)) {
    if (v === undefined) delete env[k]
    else env[k] = v
  }

  const proc = spawn(bin, args, {
    cwd: session.workingDirectory,
    env,
    shell: process.platform === 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  const live: LiveProcess = {
    proc,
    state: 'thinking',
    detail: `Đang khởi chạy ${bin} (${agent.model})...`,
    logTail: [],
    updatedAt: new Date().toISOString(),
    queue: [],
  }
  liveProcesses.set(key, live)
  updateSnapshot(session, agent, 'thinking', live.detail, proc.pid ?? null, live.logTail)

  let stdoutBuf = ''
  let assistantText = ''

  const pushLog = (line: string) => {
    const clean = line.trim()
    if (!clean) return
    live.logTail.push(clean.slice(0, 300))
    if (live.logTail.length > 20) live.logTail.shift()
  }

  proc.stdout?.on('data', (chunk: Buffer) => {
    stdoutBuf += chunk.toString('utf-8')
    const lines = stdoutBuf.split(/\r?\n/)
    stdoutBuf = lines.pop() || ''

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const evt = JSON.parse(trimmed) as Record<string, any>
        // Capture CLI session_id for --resume across turns
        if (typeof evt.session_id === 'string' && evt.session_id && evt.session_id !== agent.cliSessionId) {
          agent.cliSessionId = evt.session_id
          const latest = getSession(sessionId)
          if (latest) {
            const target = latest.agents.find(a => a.name.toLowerCase() === agent.name.toLowerCase())
            if (target) {
              target.cliSessionId = evt.session_id
              updateSession(sessionId, { agents: latest.agents })
            }
          }
        }

        if (evt.type === 'assistant' && evt.message?.content) {
          for (const block of evt.message.content) {
            if (block.type === 'text' && block.text) {
              assistantText = block.text
              pushLog(block.text)
            } else if (block.type === 'tool_use') {
              live.state = 'running'
              live.detail = `Đang chạy tool: ${block.name || 'tool'}`
              pushLog(`[tool] ${block.name || 'tool'}`)
              const cur = getSession(sessionId)
              if (cur) updateSnapshot(cur, agent, 'running', live.detail, proc.pid ?? null, [...live.logTail])
            }
          }
        } else if (typeof evt.result === 'string' && evt.result) {
          assistantText = evt.result
          pushLog(evt.result)
        }
      } catch {
        pushLog(trimmed)
      }
    }
  })

  proc.stderr?.on('data', (chunk: Buffer) => {
    const txt = chunk.toString('utf-8').trim()
    if (txt) {
      pushLog(`[stderr] ${txt}`)
    }
  })

  proc.on('close', (code) => {
    liveProcesses.delete(key)
    const curSession = getSession(sessionId)
    if (!curSession || curSession.status !== 'active') {
      if (curSession) updateSnapshot(curSession, agent, 'offline', 'Phiên đã kết thúc', null, [...live.logTail])
      return
    }

    const curAgent = curSession.agents.find(a => a.name.toLowerCase() === agent.name.toLowerCase()) || agent
    const finalState: AgentRunState = code === 0 ? 'idle' : 'error'
    const finalDetail = code === 0 ? 'Sẵn sàng (chờ lệnh)' : `CLI thoát với mã ${code}`
    updateSnapshot(curSession, curAgent, finalState, finalDetail, null, [...live.logTail])

    // If agent produced assistant text without calling team-say.cjs, also post summary to feed if non-empty
    if (assistantText.trim()) {
      const recent = getFeedMessages(sessionId).slice(-5)
      const alreadySaid = recent.some(m => m.from === curAgent.name && m.content.trim() === assistantText.trim())
      if (!alreadySaid) {
        const msg = {
          id: uuidv4(),
          sessionId,
          from: curAgent.name,
          to: 'team',
          content: assistantText.trim(),
          type: 'chat' as const,
          timestamp: new Date().toISOString(),
        }
        appendFeedMessage(msg)
        emitSyncEvent(curSession, { event: 'agent_message', data: msg })
      }
    }

    if (live.queue.length > 0) {
      const nextPrompt = live.queue.shift()!
      runAgentTurn(sessionId, curAgent.name, nextPrompt)
    }
  })

  proc.on('error', (err) => {
    liveProcesses.delete(key)
    const curSession = getSession(sessionId)
    if (curSession) {
      const errMsg = {
        id: uuidv4(),
        sessionId,
        from: 'system',
        to: 'team',
        content: `Không thể chạy CLI "${bin}" cho ${agent.name}: ${err.message}`,
        type: 'error' as const,
        timestamp: new Date().toISOString(),
      }
      appendFeedMessage(errMsg)
      emitSyncEvent(curSession, { event: 'agent_message', data: errMsg })
      updateSnapshot(curSession, agent, 'error', err.message, null, [...live.logTail])
    }
  })

  // Deliver prompt via stdin so Windows command-line length limits never trigger
  if (proc.stdin) {
    proc.stdin.write(prompt)
    proc.stdin.end()
  }

  return true
}

export function forceKillAgent(sessionId: string, agentName: string): void {
  const key = runtimeKey(sessionId, agentName)
  const live = liveProcesses.get(key)
  if (live) {
    live.queue = []
    forceKillPidTree(live.proc.pid)
    liveProcesses.delete(key)
  }
}

export function forceKillSessionAgents(session: SessionRecord): void {
  for (const ag of session.agents) {
    forceKillAgent(session.id, ag.name)
    updateSnapshot(session, ag, 'offline', 'Đã dừng', null)
  }
}

export function startSessionAgents(session: SessionRecord): void {
  for (const ag of session.agents) {
    const prompt = buildInitialPrompt(session, ag)
    runAgentTurn(session.id, ag.name, prompt)
  }
}

export function compactSessionAgents(session: SessionRecord): string[] {
  const triggered: string[] = []
  for (const ag of session.agents) {
    if (runAgentTurn(session.id, ag.name, '/compact')) {
      triggered.push(ag.name)
    }
  }
  return triggered
}

export function clearSessionContext(session: SessionRecord): void {
  forceKillSessionAgents(session)
  clearFeedMessages(session.id)
  for (const ag of session.agents) {
    delete ag.cliSessionId
  }
  updateSession(session.id, { agents: session.agents })
}

export function getSessionRuntimeStatus(session: SessionRecord): AgentRuntimeSnapshot[] {
  return session.agents.map(ag => {
    const key = runtimeKey(session.id, ag.name)
    const live = liveProcesses.get(key)
    const snap = runtimeSnapshots.get(key)
    if (live) {
      return {
        name: ag.name,
        role: ag.role,
        model: ag.model,
        cli: getCliFamily(ag.model, ag.cli),
        state: live.state,
        pid: live.proc.pid ?? null,
        cliSessionId: ag.cliSessionId || null,
        detail: live.detail,
        logTail: [...live.logTail],
        updatedAt: live.updatedAt,
      }
    }
    return snap || {
      name: ag.name,
      role: ag.role,
      model: ag.model,
      cli: getCliFamily(ag.model),
      state: session.status === 'active' ? 'idle' : 'offline',
      pid: null,
      cliSessionId: ag.cliSessionId || null,
      detail: session.status === 'active' ? 'Sẵn sàng (chờ lệnh)' : 'Không hoạt động',
      logTail: [],
      updatedAt: session.updatedAt,
    }
  })
}
