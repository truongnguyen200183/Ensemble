export type SessionStatus = 'forming' | 'active' | 'disbanded' | 'failed'
export type AgentRunState = 'idle' | 'thinking' | 'running' | 'error' | 'offline'

export interface AgentSpec {
  name: string
  role: string
  model: string
  cli?: 'agy' | 'claude'
  instruction?: string
  cliSessionId?: string
  status?: 'active' | 'stopped' | 'failed'
}

export interface AgentRuntimeSnapshot {
  name: string
  role: string
  model: string
  cli: 'agy' | 'claude'
  state: AgentRunState
  pid: number | null
  cliSessionId: string | null
  detail: string
  logTail: string[]
  updatedAt: string
}

export interface SessionRecord {
  id: string
  externalId?: string
  task: string
  notes?: string
  rules?: string
  workingDirectory: string
  status: SessionStatus
  webhookUrl?: string
  webhookSecret?: string
  agents: AgentSpec[]
  createdAt: string
  updatedAt: string
  disbandedAt?: string
}

export interface FeedMessage {
  id: string
  sessionId: string
  from: string
  to: string
  content: string
  type: 'chat' | 'system' | 'error'
  timestamp: string
}

export type SyncEventType =
  | 'session_started'
  | 'session_disbanded'
  | 'session_reactivated'
  | 'agent_message'
  | 'agent_status'
  | 'agents_updated'

export interface SyncEvent {
  event: SyncEventType
  sessionId: string
  externalId?: string
  timestamp: string
  data: unknown
}

export interface CreateSessionRequest {
  id?: string
  externalId?: string
  task: string
  notes?: string
  rules?: string
  workingDirectory?: string
  webhookUrl?: string
  webhookSecret?: string
  autoStart?: boolean
  agents?: AgentSpec[]
}
