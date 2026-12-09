import { spawn, execFileSync, type ChildProcess } from 'child_process'
import fs from 'fs'
import { createRequire } from 'module'
import os from 'os'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import { BIN_DIR, config } from './config'
import {
  appendFeedMessage,
  clearFeedMessages,
  getFeedMessages,
  getSession,
  updateAgentCliSessionId,
  updateSession,
} from './store'
import { emitSyncEvent } from './sync'
import type { AgentRunState, AgentRuntimeSnapshot, AgentSpec, SessionRecord } from './types'

const require = createRequire(import.meta.url)

function loadNodePty(): { spawn: (...args: any[]) => any } | null {
  if (process.env.ENSEMBLE_USE_PTY === '0') return null
  try {
    return require('node-pty')
  } catch {
    return null
  }
}

function stripAnsi(str: string): string {
  return str.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g, '')
}

interface LiveProcess {
  proc: ChildProcess | null
  ptyProc?: any
  persistent: boolean
  busy: boolean
  currentPrompt: string
  assistantText: string
  lastStderr: string
  lastStepKey: string
  state: AgentRunState
  detail: string
  logTail: string[]
  updatedAt: string
  queue: string[]
}

const liveProcesses = new Map<string, LiveProcess>()
const runtimeSnapshots = new Map<string, AgentRuntimeSnapshot>()

function runtimeKey(sessionId: string, agentName: string): string {
  return `${sessionId}::${agentName.toLowerCase()}`
}

function buildWinPath(): string {
  const home = os.homedir()
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
  const extra = [
    path.join(localAppData, 'agy', 'bin'),
    path.join(home, '.local', 'bin'),
    path.join(appData, 'npm'),
  ]
  const current = (process.env.PATH || process.env.Path || '').split(';').filter(Boolean)
  return Array.from(new Set([...extra, ...current])).join(';')
}

export function getCliFamily(model: string, explicitCli?: 'agy' | 'claude'): 'claude' | 'agy' {
  if (explicitCli === 'claude' || explicitCli === 'agy') return explicitCli
  const m = (model || '').trim().toLowerCase()
  if (m.startsWith('cc-') || m === 'claude') return 'claude'
  return 'agy'
}

function resolveCliArgs(
  model: string,
  prompt: string,
  cliSessionId?: string,
  explicitCli?: 'agy' | 'claude',
): { bin: string; args: string[]; useStdinPrompt: boolean; envPatch: Record<string, string | undefined> } {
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
      '--input-format', 'stream-json',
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
      useStdinPrompt: true,
      envPatch: { ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: undefined },
    }
  }

  let agyModel = model || 'gemini-4-hydrogen-medium'
  let agyEffort = ''
  const orchMatch = agyModel.match(/^(gemini-pro-orchestrator(?:-neon)?)-(low|medium|high|xhigh)$/i)
  if (orchMatch) {
    agyModel = orchMatch[1]
    agyEffort = orchMatch[2].toLowerCase()
  }

  const args = [
    '--output-format', 'stream-json',
    '--dangerously-skip-permissions',
    '--model', agyModel,
  ]
  if (agyEffort) args.push('--effort', agyEffort)
  if (cliSessionId) args.push('--resume', cliSessionId)
  args.push('-p', prompt)

  return {
    bin: 'agy',
    args,
    useStdinPrompt: false,
    envPatch: { GEMINI_API_KEY: undefined, GOOGLE_API_KEY: undefined },
  }
}

function resolveWindowsExecutable(cmd: string, winPath: string): { file: string; useShell: boolean } {
  try {
    const out = execFileSync('where.exe', [cmd], {
      encoding: 'utf-8',
      env: { ...process.env, PATH: winPath, Path: winPath },
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    const candidates = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    const exe = candidates.find(c => c.toLowerCase().endsWith('.exe'))
    if (exe) return { file: exe, useShell: false }
    const cmdFile = candidates.find(c => /\.(cmd|bat)$/i.test(c))
    if (cmdFile) return { file: cmdFile, useShell: true }
    if (candidates[0]) return { file: candidates[0], useShell: false }
  } catch {}
  return { file: cmd, useShell: true }
}

export function checkWindowsCliAvailability(): { agy: string | null; claude: string | null } {
  const winPath = buildWinPath()
  const probe = (cmd: string): string | null => {
    try {
      const finder = process.platform === 'win32' ? 'where.exe' : 'which'
      const out = execFileSync(finder, [cmd], {
        encoding: 'utf-8',
        env: { ...process.env, PATH: winPath, Path: winPath },
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      })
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
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } catch {}
  } else {
    try { process.kill(-pid, 'SIGKILL') } catch {
      try { process.kill(pid, 'SIGKILL') } catch {}
    }
  }
}

function updateSnapshot(
  session: SessionRecord,
  agent: AgentSpec,
  state: AgentRunState,
  detail: string,
  pid: number | null,
  logTail?: string[],
): void {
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
  const teammates = session.agents
    .filter(a => a.name.toLowerCase() !== agent.name.toLowerCase())
    .map(a => `${a.name} [${a.role}]`)

  return [
    `You are ${agent.name} (${agent.role.toUpperCase()}) in session "${session.id}".`,
    teammates.length > 0 ? `Teammates: ${teammates.join(', ')}` : 'You are working solo in this session.',
    `TASK:\n${session.task}`,
    session.notes ? `TASK NOTES / DESCRIPTION:\n${session.notes}` : '',
    session.rules ? `MANDATORY TASK RULES (MUST OBEY):\n${session.rules}` : '',
    agent.instruction ? `YOUR ROLE ASSIGNMENT (${agent.name}):\n${agent.instruction}` : '',
    `COMMUNICATION RULES:`,
    `1. Simply write your response directly in clean Markdown — the system automatically posts your reply to the group chat and notifies any @mentioned teammates (e.g. @Lead, @Reviewer, @Worker).`,
    `2. Do NOT run \`node team-say.cjs "..."\` with inline Markdown/backticks in the shell (shell quotes corrupt backticks like \`t/\`n). Only use \`node "${teamReadScript}" ${session.id}\` if you need to re-read older feed messages.`,
    `3. OUTPUT FORMAT: Use bullet/numbered lists for items, **bold** key findings/important points, and \`inline code\` for file paths, symbols, commands, and key values. Do NOT prefix your message with "${agent.name}:" or "${agent.role}:".`,
    `4. NEVER use built-in ListAgents/SendMessage/manage_subagents/subagent tools to contact teammates.`,
  ].filter(Boolean).join('\n\n')
}

export async function buildTurnPrompt(session: SessionRecord, agent: AgentSpec, prompt: string): Promise<string> {
  if (!agent.cliSessionId || prompt.startsWith(`You are ${agent.name} (`) || prompt.trim() === '/compact') {
    return prompt
  }
  const teamReadScript = path.join(BIN_DIR, 'team-read.cjs')
  const teammates = session.agents
    .filter(a => a.name.toLowerCase() !== agent.name.toLowerCase())
    .map(a => `${a.name} [${a.role}]`)
  const recentAll = await getFeedMessages(session.id)
  // Only include messages after this agent's last message (up to 4) and cap length so we don't bloat context or trigger temp-file round-trips
  let lastOwnIdx = -1
  for (let i = recentAll.length - 1; i >= 0; i--) {
    if (recentAll[i].from.toLowerCase() === agent.name.toLowerCase()) {
      lastOwnIdx = i
      break
    }
  }
  const unseen = (lastOwnIdx >= 0 ? recentAll.slice(lastOwnIdx + 1) : recentAll).slice(-4)
  const feedBlock = unseen.length > 0
    ? `NEW TEAM MESSAGES:\n${unseen.map(m => `- [${m.from} -> ${m.to}]: ${m.content.length > 800 ? m.content.slice(0, 800) + '...(truncated)' : m.content}`).join('\n')}`
    : ''

  return [
    `[ENSEMBLE GROUP CHAT | Session: ${session.id} | You: ${agent.name} (${agent.role}) | Teammates: ${teammates.join(', ') || 'none'}]`,
    `RULE: Write your reply directly in clean Markdown (lists, **bold** highlights, \`inline code\` for paths/symbols) and @mention teammates (e.g. ${session.agents.filter(a => a.name.toLowerCase() !== agent.name.toLowerCase()).map(a => '@' + a.name).join(', ')}) to hand off work. Do NOT prefix with "${agent.name}:". Do NOT run team-say.cjs with backticks in shell, and do NOT use built-in subagent/ListAgents/manage_subagents tools. (To read older messages: \`node "${teamReadScript}" ${session.id}\`).`,
    feedBlock,
    prompt,
  ].filter(Boolean).join('\n\n')
}

export async function runAgentTurn(
  sessionId: string,
  agentName: string,
  prompt: string,
  allowResumeRetry = true,
): Promise<boolean> {
  const session = await getSession(sessionId)
  if (!session || session.status !== 'active') return false
  const agent = session.agents.find(a => a.name.toLowerCase() === agentName.toLowerCase())
  if (!agent) return false

  const effectivePrompt = await buildTurnPrompt(session, agent, prompt)

  const key = runtimeKey(sessionId, agent.name)
  const existing = liveProcesses.get(key)
  if (existing) {
    if (existing.persistent && !existing.busy) {
      existing.busy = true
      existing.currentPrompt = prompt
      existing.assistantText = ''
      existing.lastStderr = ''
      existing.lastStepKey = ''
      existing.state = 'thinking'
      existing.detail = `Đang xử lý (${agent.model})...`
      existing.updatedAt = new Date().toISOString()
      updateSnapshot(session, agent, 'thinking', existing.detail, existing.proc?.pid ?? existing.ptyProc?.pid ?? null, [...existing.logTail])

      if (existing.ptyProc) {
        const tmpFile = path.join(os.tmpdir(), `ensemble-pty-${uuidv4()}.txt`)
        const replyFile = path.join(os.tmpdir(), `ensemble-reply-${uuidv4()}.md`)
        const teamSayScript = path.join(BIN_DIR, 'team-say.cjs')
        fs.writeFileSync(tmpFile, effectivePrompt, 'utf-8')
        existing.ptyProc.write(`Read and follow "${tmpFile}". Write your Markdown response to "${replyFile}" and send it via: node "${teamSayScript}" ${sessionId} ${agent.name} team --file "${replyFile}"\r`)
      } else if (existing.proc?.stdin) {
        existing.proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: effectivePrompt } }) + '\n')
      }
      return true
    }
    if (prompt.trim() === '/compact' && existing.queue.some(q => q.trim() === '/compact')) {
      return true
    }
    existing.queue.push(prompt)
    return true
  }

  const winPath = buildWinPath()
  const cliFamily = getCliFamily(agent.model, agent.cli)
  const ptyMod = cliFamily === 'agy' ? loadNodePty() : null

  if (ptyMod && cliFamily === 'agy') {
    const { bin, envPatch } = resolveCliArgs(agent.model, effectivePrompt, agent.cliSessionId, agent.cli)
    const resolved = resolveWindowsExecutable(bin, winPath)
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) env[k] = v
    }
    env.PATH = winPath
    env.Path = winPath
    env.ENSEMBLE_WIN_PORT = String(config.port)
    for (const [k, v] of Object.entries(envPatch)) {
      if (v === undefined) delete env[k]
      else env[k] = v
    }

    const agyArgs = ['--dangerously-skip-permissions', '--model', agent.model || 'gemini-4-hydrogen-medium']
    if (agent.cliSessionId) agyArgs.push('--resume', agent.cliSessionId)

    const ptyProc = ptyMod.spawn(resolved.file, agyArgs, {
      name: 'xterm-256color',
      cols: 120,
      rows: 40,
      cwd: session.workingDirectory,
      env,
    })

    const live: LiveProcess = {
      proc: null,
      ptyProc,
      persistent: true,
      busy: true,
      currentPrompt: prompt,
      assistantText: '',
      lastStderr: '',
      lastStepKey: '',
      state: 'thinking',
      detail: `Đang giữ ${bin} trong RAM (${agent.model})...`,
      logTail: [`[pty] ${bin} (${agent.model}) persistent RAM session`],
      updatedAt: new Date().toISOString(),
      queue: [],
    }
    liveProcesses.set(key, live)
    updateSnapshot(session, agent, 'thinking', live.detail, ptyProc.pid ?? null, [...live.logTail])

    let ptyBuf = ''
    ptyProc.onData((chunk: string) => {
      ptyBuf += stripAnsi(chunk)
      const lines = ptyBuf.split(/\r?\n/)
      ptyBuf = lines.pop() || ''
      for (const l of lines) {
        const clean = l.trim()
        if (!clean) continue
        live.logTail.push(clean.slice(0, 300))
        if (live.logTail.length > 20) live.logTail.shift()
      }
    })

    ptyProc.onExit(async ({ exitCode }: { exitCode: number }) => {
      liveProcesses.delete(key)
      const curSession = await getSession(sessionId)
      if (curSession) {
        updateSnapshot(curSession, agent, exitCode === 0 ? 'offline' : 'error', `PTY thoát mã ${exitCode}`, null, [...live.logTail])
      }
    })

    // Wait briefly for TUI prompt readiness on initial spawn, then send turn via file + team-say --file
    const tmpFile = path.join(os.tmpdir(), `ensemble-pty-${uuidv4()}.txt`)
    const replyFile = path.join(os.tmpdir(), `ensemble-reply-${uuidv4()}.md`)
    const teamSayScript = path.join(BIN_DIR, 'team-say.cjs')
    fs.writeFileSync(tmpFile, effectivePrompt, 'utf-8')
    setTimeout(() => {
      if (!liveProcesses.has(key)) return
      ptyProc.write(`Read and follow "${tmpFile}". Write your Markdown response to "${replyFile}" and send it via: node "${teamSayScript}" ${sessionId} ${agent.name} team --file "${replyFile}"\r`)
    }, 2500)

    return true
  }

  const { bin, args, useStdinPrompt, envPatch } = resolveCliArgs(agent.model, effectivePrompt, agent.cliSessionId, agent.cli)
  const resolved = resolveWindowsExecutable(bin, winPath)

  let tempPromptFile: string | null = null
  const finalArgs = [...args]
  if (!useStdinPrompt && (resolved.useShell || effectivePrompt.length > 28000)) {
    tempPromptFile = path.join(os.tmpdir(), `ensemble-prompt-${uuidv4()}.txt`)
    fs.writeFileSync(tempPromptFile, effectivePrompt, 'utf-8')
    finalArgs[finalArgs.length - 1] = `Read and execute the full instructions in file: ${tempPromptFile}`
  }

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: winPath,
    Path: winPath,
    ENSEMBLE_WIN_PORT: String(config.port),
  }
  for (const [k, v] of Object.entries(envPatch)) {
    if (v === undefined) delete env[k]
    else env[k] = v
  }

  const isPersistentClaude = cliFamily === 'claude'
  const proc = spawn(resolved.file, finalArgs, {
    cwd: session.workingDirectory,
    env,
    shell: resolved.useShell,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })

  const live: LiveProcess = {
    proc,
    persistent: isPersistentClaude,
    busy: true,
    currentPrompt: prompt,
    assistantText: '',
    lastStderr: '',
    lastStepKey: '',
    state: 'thinking',
    detail: `Đang khởi chạy ${bin} (${agent.model})...`,
    logTail: [],
    updatedAt: new Date().toISOString(),
    queue: [],
  }
  liveProcesses.set(key, live)
  updateSnapshot(session, agent, 'thinking', live.detail, proc.pid ?? null, live.logTail)

  let stdoutBuf = ''

  const pushLog = (line: string) => {
    const clean = line.trim()
    if (!clean) return
    live.logTail.push(clean.slice(0, 300))
    if (live.logTail.length > 20) live.logTail.shift()
  }

  pushLog(`[spawn] ${bin} (${agent.model})${isPersistentClaude ? ' [RAM stream-json]' : ''}${agent.cliSessionId ? ' --resume' : ''}`)

  const completePersistentTurn = async () => {
    const curSession = await getSession(sessionId)
    if (!curSession || curSession.status !== 'active') return
    const curAgent = curSession.agents.find(a => a.name.toLowerCase() === agent.name.toLowerCase()) || agent
    live.busy = false
    live.state = 'idle'
    live.detail = 'Sẵn sàng (chờ lệnh)'
    live.updatedAt = new Date().toISOString()
    updateSnapshot(curSession, curAgent, 'idle', live.detail, proc.pid ?? null, [...live.logTail])

    const text = live.assistantText.trim()
    live.assistantText = ''
    if (text) {
      const isNoCompactErr = live.currentPrompt.trim() === '/compact' && /no messages to compact/i.test(text)
      const recent = (await getFeedMessages(sessionId)).slice(-5)
      const alreadySaid = recent.some(m => m.from === curAgent.name && m.content.trim() === text)
      if (!alreadySaid && !isNoCompactErr) {
        const cleanedContent = text.replace(new RegExp(`^(${curAgent.name}|${curAgent.role})\\s*:\\s*`, 'i'), '')
        const msg = {
          id: uuidv4(),
          sessionId,
          from: curAgent.name,
          to: 'team',
          content: cleanedContent,
          type: 'chat' as const,
          timestamp: new Date().toISOString(),
        }
        await appendFeedMessage(msg)
        emitSyncEvent(curSession, { event: 'agent_message', data: msg })

        const lowerText = msg.content.toLowerCase()
        const mentionedTargets = curSession.agents.filter(a => {
          if (a.name.toLowerCase() === curAgent.name.toLowerCase()) return false
          return lowerText.includes(`@${a.name.toLowerCase()}`) || lowerText.includes(`@${a.role.toLowerCase()}`)
        })
        for (const t of mentionedTargets) {
          void runAgentTurn(sessionId, t.name, `[Team message from ${curAgent.name}]: ${msg.content}`)
        }
      }
    }

    if (live.queue.length > 0) {
      const nextPrompt = live.queue.shift()!
      void runAgentTurn(sessionId, curAgent.name, nextPrompt)
    }
  }

  const processStdoutLine = (rawLine: string) => {
    const trimmed = rawLine.trim()
    if (!trimmed) return
    try {
      const evt = JSON.parse(trimmed) as Record<string, any>
      const detectedSessionId =
        (typeof evt.session_id === 'string' && evt.session_id) ||
        (typeof evt.conversation_id === 'string' && evt.conversation_id) ||
        (typeof evt.result?.conversation_id === 'string' && evt.result.conversation_id) ||
        (typeof evt.step_update?.conversation_id === 'string' && evt.step_update.conversation_id) ||
        ''
      if (detectedSessionId && detectedSessionId !== agent.cliSessionId) {
        agent.cliSessionId = detectedSessionId
        void updateAgentCliSessionId(sessionId, agent.name, detectedSessionId).catch((err) => {
          console.warn(`[win] Failed to persist cliSessionId for ${agent.name}:`, (err as Error).message)
        })
      }

      if (evt.event === 'result' && typeof evt.result?.response === 'string' && evt.result.response) {
        live.assistantText = evt.result.response
        pushLog(evt.result.response)
      } else if (evt.event === 'step_update' && evt.step_update) {
        const st = evt.step_update as Record<string, any>
        const stepType = String(st.step_type || st.type || 'step')
        if (stepType !== 'agent_response' && stepType !== 'user_input' && st.state === 'ACTIVE') {
          const specificTool =
            st.tool_name ||
            st.toolName ||
            st.name ||
            st.tool?.name ||
            st.tool_call?.name ||
            st.function?.name ||
            st.title ||
            ''
          const label = specificTool && String(specificTool) !== stepType
            ? String(specificTool)
            : (stepType === 'tool' && st.step_index !== undefined ? `tool #${st.step_index}` : stepType)
          const stepKey = `${st.step_index ?? ''}:${label}`
          if (stepKey !== live.lastStepKey) {
            live.lastStepKey = stepKey
            live.state = 'running'
            live.detail = `Đang chạy: ${label}`
            pushLog(`[step] ${label}`)
            updateSnapshot(session, agent, 'running', live.detail, proc.pid ?? null, [...live.logTail])
          }
        }
      } else if (evt.type === 'assistant' && evt.message?.content) {
        for (const block of evt.message.content) {
          if (block.type === 'text' && block.text) {
            live.assistantText = block.text
            pushLog(block.text)
          } else if (block.type === 'tool_use') {
            live.state = 'running'
            live.detail = `Đang chạy tool: ${block.name || 'tool'}`
            pushLog(`[tool] ${block.name || 'tool'}`)
            updateSnapshot(session, agent, 'running', live.detail, proc.pid ?? null, [...live.logTail])
          }
        }
      } else if (evt.type === 'message' && evt.role === 'assistant' && typeof evt.content === 'string' && evt.content) {
        live.assistantText = evt.delta ? live.assistantText + evt.content : evt.content
        pushLog(evt.content)
      } else if (evt.type === 'tool_use') {
        const toolName = evt.tool_name || evt.name || 'tool'
        live.state = 'running'
        live.detail = `Đang chạy tool: ${toolName}`
        pushLog(`[tool] ${toolName}`)
        updateSnapshot(session, agent, 'running', live.detail, proc.pid ?? null, [...live.logTail])
      } else if (evt.type === 'result') {
        if (typeof evt.result === 'string' && evt.result) {
          live.assistantText = evt.result
          pushLog(evt.result)
        }
        if (live.persistent) {
          void completePersistentTurn()
        }
      } else if (typeof evt.result === 'string' && evt.result) {
        live.assistantText = evt.result
        pushLog(evt.result)
      } else if (typeof evt.response === 'string' && evt.response) {
        live.assistantText = evt.response
        pushLog(evt.response)
      } else if (typeof evt.text === 'string' && evt.text) {
        live.assistantText = evt.text
        pushLog(evt.text)
      } else {
        pushLog(`[evt:${evt.type || 'json'}] ${trimmed.slice(0, 200)}`)
      }
    } catch {
      pushLog(trimmed)
    }
  }

  proc.stdout?.on('data', (chunk: Buffer) => {
    stdoutBuf += chunk.toString('utf-8')
    const lines = stdoutBuf.split(/\r?\n/)
    stdoutBuf = lines.pop() || ''
    for (const line of lines) {
      processStdoutLine(line)
    }
  })

  proc.stderr?.on('data', (chunk: Buffer) => {
    const txt = chunk.toString('utf-8').trim()
    if (txt) {
      live.lastStderr = txt
      pushLog(`[stderr] ${txt}`)
    }
  })

  proc.on('close', async (code) => {
    liveProcesses.delete(key)
    if (stdoutBuf.trim()) {
      processStdoutLine(stdoutBuf)
      stdoutBuf = ''
    }
    if (tempPromptFile) {
      try { fs.unlinkSync(tempPromptFile) } catch {}
    }
    const curSession = await getSession(sessionId)
    if (!curSession || curSession.status !== 'active') {
      if (curSession) updateSnapshot(curSession, agent, 'offline', 'Phiên đã kết thúc', null, [...live.logTail])
      return
    }

    const curAgent = curSession.agents.find(a => a.name.toLowerCase() === agent.name.toLowerCase()) || agent

    if (code === 0 && !live.assistantText.trim() && curAgent.cliSessionId && allowResumeRetry && !live.persistent) {
      console.warn(`[win] ${curAgent.name} (${bin}) exited 0 with empty output on --resume ${curAgent.cliSessionId}; retrying without --resume`)
      delete curAgent.cliSessionId
      await updateSession(sessionId, { agents: curSession.agents })
      void runAgentTurn(sessionId, curAgent.name, prompt, false)
      return
    }

    const finalState: AgentRunState = code === 0 ? 'idle' : 'error'
    const errSummary = live.lastStderr ? live.lastStderr.split(/\r?\n/)[0].slice(0, 140) : ''
    const finalDetail = code === 0
      ? (live.assistantText.trim() ? 'Sẵn sàng (chờ lệnh)' : 'CLI hoàn tất (không có text phản hồi)')
      : (errSummary ? `CLI thoát mã ${code}: ${errSummary}` : `CLI thoát với mã ${code}`)
    updateSnapshot(curSession, curAgent, finalState, finalDetail, null, [...live.logTail])

    if (code !== 0 && !live.assistantText.trim() && live.lastStderr) {
      console.error(`[win] ${curAgent.name} (${bin}) exited with code ${code}: ${live.lastStderr}`)
      const errMsg = {
        id: uuidv4(),
        sessionId,
        from: 'system',
        to: 'team',
        content: `❌ ${curAgent.name} (${bin}) thoát với mã ${code}:\n\`\`\`\n${live.lastStderr.slice(0, 800)}\n\`\`\``,
        type: 'error' as const,
        timestamp: new Date().toISOString(),
      }
      await appendFeedMessage(errMsg)
      emitSyncEvent(curSession, { event: 'agent_message', data: errMsg })
    }

    if (live.assistantText.trim()) {
      const isNoCompactErr = live.currentPrompt.trim() === '/compact' && /no messages to compact/i.test(live.assistantText)
      const recent = (await getFeedMessages(sessionId)).slice(-5)
      const alreadySaid = recent.some(m => m.from === curAgent.name && m.content.trim() === live.assistantText.trim())
      if (!alreadySaid && !isNoCompactErr) {
        const cleanedContent = live.assistantText.trim().replace(new RegExp(`^(${curAgent.name}|${curAgent.role})\\s*:\\s*`, 'i'), '')
        const msg = {
          id: uuidv4(),
          sessionId,
          from: curAgent.name,
          to: 'team',
          content: cleanedContent,
          type: 'chat' as const,
          timestamp: new Date().toISOString(),
        }
        await appendFeedMessage(msg)
        emitSyncEvent(curSession, { event: 'agent_message', data: msg })

        const lowerText = msg.content.toLowerCase()
        const mentionedTargets = curSession.agents.filter(a => {
          if (a.name.toLowerCase() === curAgent.name.toLowerCase()) return false
          return lowerText.includes(`@${a.name.toLowerCase()}`) || lowerText.includes(`@${a.role.toLowerCase()}`)
        })
        for (const t of mentionedTargets) {
          void runAgentTurn(sessionId, t.name, `[Team message from ${curAgent.name}]: ${msg.content}`)
        }
      }
    }

    if (live.queue.length > 0) {
      const nextPrompt = live.queue.shift()!
      void runAgentTurn(sessionId, curAgent.name, nextPrompt)
    }
  })

  proc.on('error', async (err) => {
    liveProcesses.delete(key)
    const curSession = await getSession(sessionId)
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
      await appendFeedMessage(errMsg)
      emitSyncEvent(curSession, { event: 'agent_message', data: errMsg })
      updateSnapshot(curSession, agent, 'error', err.message, null, [...live.logTail])
    }
  })

  if (proc.stdin) {
    if (isPersistentClaude) {
      proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: effectivePrompt } }) + '\n')
    } else {
      if (useStdinPrompt) {
        proc.stdin.write(effectivePrompt)
      }
      proc.stdin.end()
    }
  }

  return true
}

export function markAgentTurnIdle(sessionId: string, agentName: string): void {
  const key = runtimeKey(sessionId, agentName)
  const live = liveProcesses.get(key)
  if (!live || !live.ptyProc) return
  live.busy = false
  live.state = 'idle'
  live.detail = 'Sẵn sàng (chờ lệnh)'
  live.updatedAt = new Date().toISOString()
  void getSession(sessionId).then(s => {
    if (!s) return
    const ag = s.agents.find(a => a.name.toLowerCase() === agentName.toLowerCase())
    if (ag) updateSnapshot(s, ag, 'idle', live.detail, live.ptyProc?.pid ?? null, [...live.logTail])
  })
  if (live.queue.length > 0) {
    const nextPrompt = live.queue.shift()!
    void runAgentTurn(sessionId, agentName, nextPrompt)
  }
}

export function forceKillAgent(sessionId: string, agentName: string): void {
  const key = runtimeKey(sessionId, agentName)
  const live = liveProcesses.get(key)
  if (live) {
    live.queue = []
    if (live.ptyProc) {
      try { live.ptyProc.kill() } catch {}
    }
    if (live.proc) {
      try { live.proc.stdin?.end() } catch {}
      forceKillPidTree(live.proc.pid)
    }
    liveProcesses.delete(key)
  }
}

export function forceKillSessionAgents(session: SessionRecord): void {
  for (const ag of session.agents) {
    forceKillAgent(session.id, ag.name)
    updateSnapshot(session, ag, 'offline', 'Đã dừng', null)
  }
}

export async function startSessionAgents(session: SessionRecord): Promise<void> {
  await Promise.all(
    session.agents.map(ag => runAgentTurn(session.id, ag.name, buildInitialPrompt(session, ag))),
  )
}

export async function compactSessionAgents(session: SessionRecord): Promise<string[]> {
  const triggered: string[] = []
  for (const ag of session.agents) {
    if (!ag.cliSessionId) continue
    if (await runAgentTurn(session.id, ag.name, '/compact')) {
      triggered.push(ag.name)
    }
  }
  return triggered
}

export async function clearSessionContext(session: SessionRecord): Promise<void> {
  forceKillSessionAgents(session)
  await clearFeedMessages(session.id)
  for (const ag of session.agents) {
    delete ag.cliSessionId
  }
  await updateSession(session.id, { agents: session.agents })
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
        pid: live.proc?.pid ?? live.ptyProc?.pid ?? null,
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
      cli: getCliFamily(ag.model, ag.cli),
      state: session.status === 'active' ? 'idle' : 'offline',
      pid: null,
      cliSessionId: ag.cliSessionId || null,
      detail: session.status === 'active' ? 'Sẵn sàng (chờ lệnh)' : 'Không hoạt động',
      logTail: [],
      updatedAt: session.updatedAt,
    }
  })
}
