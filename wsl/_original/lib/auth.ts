import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { IncomingMessage } from 'http'

export interface UserRecord {
  username: string
  role: 'admin' | 'user'
  salt: string
  passwordHash: string
  createdAt: string
}

interface UsersStore {
  secret: string
  users: UserRecord[]
}

export interface SessionUser {
  username: string
  role: 'admin' | 'user'
}

const SESSION_COOKIE_NAME = 'ensemble_session'
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

function getUsersFilePath(): string {
  const home = process.env.HOME || os.homedir()
  return path.join(home, '.ensemble', 'users.json')
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex')
}

function verifyPasswordHash(password: string, salt: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashPassword(password, salt), 'hex')
  const expected = Buffer.from(expectedHash, 'hex')
  if (actual.length !== expected.length) return false
  return crypto.timingSafeEqual(actual, expected)
}

function loadStore(): UsersStore {
  const filePath = getUsersFilePath()
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }

  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as UsersStore
      if (parsed && typeof parsed.secret === 'string' && Array.isArray(parsed.users) && parsed.users.length > 0) {
        return parsed
      }
    } catch {
      // Fall through to re-initialize default store if file is empty/corrupt
    }
  }

  const salt = crypto.randomBytes(16).toString('hex')
  const defaultStore: UsersStore = {
    secret: crypto.randomBytes(32).toString('hex'),
    users: [
      {
        username: 'admin',
        role: 'admin',
        salt,
        passwordHash: hashPassword('123qwe', salt),
        createdAt: new Date().toISOString(),
      },
    ],
  }
  saveStore(defaultStore)
  return defaultStore
}

function saveStore(store: UsersStore): void {
  const filePath = getUsersFilePath()
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  fs.writeFileSync(filePath, JSON.stringify(store, null, 2), { encoding: 'utf-8', mode: 0o600 })
}

export function ensureAuthInitialized(): void {
  loadStore()
}

export function verifyCredentials(username: string, password: string): SessionUser | null {
  const cleanUser = username.trim()
  if (!cleanUser || !password) return null
  const store = loadStore()
  const found = store.users.find(u => u.username === cleanUser)
  if (!found) return null
  if (!verifyPasswordHash(password, found.salt, found.passwordHash)) return null
  return { username: found.username, role: found.role }
}

export function createSessionToken(user: SessionUser): string {
  const store = loadStore()
  const payload = Buffer.from(
    JSON.stringify({ u: user.username, r: user.role, exp: Date.now() + SESSION_TTL_MS }),
    'utf-8'
  ).toString('base64url')
  const sig = crypto.createHmac('sha256', store.secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie
  if (!header) return {}
  const result: Record<string, string> = {}
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (key) result[key] = decodeURIComponent(val)
  }
  return result
}

export function verifySessionToken(req: IncomingMessage): SessionUser | null {
  const cookies = parseCookies(req)
  const token = cookies[SESSION_COOKIE_NAME]
  if (!token) return null

  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [payload, sig] = parts

  const store = loadStore()
  const expectedSig = crypto.createHmac('sha256', store.secret).update(payload).digest('base64url')
  const actualBuf = Buffer.from(sig, 'utf-8')
  const expectedBuf = Buffer.from(expectedSig, 'utf-8')
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return null
  }

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      u?: string
      r?: string
      exp?: number
    }
    if (!data.u || !data.exp || data.exp < Date.now()) return null
    const existing = store.users.find(u => u.username === data.u)
    if (!existing) return null
    return { username: existing.username, role: existing.role }
  } catch {
    return null
  }
}

export function buildSessionCookie(token: string, req: IncomingMessage): string {
  const isHttps = req.headers['x-forwarded-proto'] === 'https'
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ]
  if (isHttps) parts.push('Secure')
  return parts.join('; ')
}

export function buildClearSessionCookie(req: IncomingMessage): string {
  const isHttps = req.headers['x-forwarded-proto'] === 'https'
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ]
  if (isHttps) parts.push('Secure')
  return parts.join('; ')
}

export function isLocalCliRequest(req: IncomingMessage): boolean {
  const remote = req.socket?.remoteAddress || ''
  const isLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  if (!isLoopback) return false
  // Any tunnel/proxy or browser navigation headers must authenticate via session cookie
  if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.headers['cf-ray']) return false
  if (req.headers['sec-fetch-mode'] || req.headers['origin']) return false
  return true
}

export function listUsers(): Array<{ username: string; role: 'admin' | 'user'; createdAt: string }> {
  const store = loadStore()
  return store.users.map(u => ({
    username: u.username,
    role: u.role,
    createdAt: u.createdAt,
  }))
}

export function createUser(username: string, password: string, role: 'admin' | 'user' = 'user'): { ok: boolean; error?: string } {
  const cleanUser = username.trim()
  if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(cleanUser)) {
    return { ok: false, error: 'Tên đăng nhập phải từ 2-32 ký tự (chữ, số, _, ., -)' }
  }
  if (!password || password.length < 4) {
    return { ok: false, error: 'Mật khẩu phải có ít nhất 4 ký tự' }
  }
  const store = loadStore()
  if (store.users.some(u => u.username.toLowerCase() === cleanUser.toLowerCase())) {
    return { ok: false, error: `Tài khoản "${cleanUser}" đã tồn tại` }
  }
  const salt = crypto.randomBytes(16).toString('hex')
  store.users.push({
    username: cleanUser,
    role: role === 'admin' ? 'admin' : 'user',
    salt,
    passwordHash: hashPassword(password, salt),
    createdAt: new Date().toISOString(),
  })
  saveStore(store)
  return { ok: true }
}

export function deleteUser(targetUsername: string, currentUsername: string): { ok: boolean; error?: string } {
  const cleanTarget = targetUsername.trim()
  if (cleanTarget === currentUsername) {
    return { ok: false, error: 'Không thể xóa tài khoản đang đăng nhập' }
  }
  const store = loadStore()
  const idx = store.users.findIndex(u => u.username === cleanTarget)
  if (idx === -1) {
    return { ok: false, error: 'Không tìm thấy tài khoản' }
  }
  if (store.users[idx].role === 'admin') {
    const adminCount = store.users.filter(u => u.role === 'admin').length
    if (adminCount <= 1) {
      return { ok: false, error: 'Không thể xóa tài khoản admin cuối cùng' }
    }
  }
  store.users.splice(idx, 1)
  saveStore(store)
  return { ok: true }
}

export function changePassword(username: string, oldPassword: string, newPassword: string): { ok: boolean; error?: string } {
  if (!newPassword || newPassword.length < 4) {
    return { ok: false, error: 'Mật khẩu mới phải có ít nhất 4 ký tự' }
  }
  const store = loadStore()
  const user = store.users.find(u => u.username === username)
  if (!user) {
    return { ok: false, error: 'Không tìm thấy tài khoản' }
  }
  if (!verifyPasswordHash(oldPassword, user.salt, user.passwordHash)) {
    return { ok: false, error: 'Mật khẩu hiện tại không đúng' }
  }
  const salt = crypto.randomBytes(16).toString('hex')
  user.salt = salt
  user.passwordHash = hashPassword(newPassword, salt)
  saveStore(store)
  return { ok: true }
}
