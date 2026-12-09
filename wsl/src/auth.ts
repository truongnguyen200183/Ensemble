import crypto from 'crypto'
import fs from 'fs'
import type { IncomingMessage } from 'http'
import path from 'path'
import { config } from './config'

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
  return path.join(config.dataDir, 'users.json')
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

function saveStore(store: UsersStore): void {
  const filePath = getUsersFilePath()
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(store, null, 2), { encoding: 'utf-8', mode: 0o600 })
}

function loadStore(): UsersStore {
  const filePath = getUsersFilePath()
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as UsersStore
      if (parsed && typeof parsed.secret === 'string' && Array.isArray(parsed.users) && parsed.users.length > 0) {
        return parsed
      }
    } catch {}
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

export function ensureAuthInitialized(): void {
  loadStore()
}

export function verifyCredentials(username: string, password: string): SessionUser | null {
  const store = loadStore()
  const user = store.users.find(u => u.username.toLowerCase() === username.trim().toLowerCase())
  if (!user) return null
  if (!verifyPasswordHash(password, user.salt, user.passwordHash)) return null
  return { username: user.username, role: user.role }
}

export function createSessionToken(user: SessionUser): string {
  const store = loadStore()
  const payload = Buffer.from(
    JSON.stringify({ username: user.username, role: user.role, exp: Date.now() + SESSION_TTL_MS }),
    'utf-8',
  ).toString('base64url')
  const sig = crypto.createHmac('sha256', store.secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

export function verifySessionToken(req: IncomingMessage): SessionUser | null {
  const rawCookie = req.headers.cookie || ''
  const parts = rawCookie.split(';').map(s => s.trim())
  const pair = parts.find(p => p.startsWith(`${SESSION_COOKIE_NAME}=`))
  if (!pair) return null
  const token = decodeURIComponent(pair.slice(SESSION_COOKIE_NAME.length + 1))
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return null

  const store = loadStore()
  const expectedSig = crypto.createHmac('sha256', store.secret).update(payload).digest('base64url')
  const a = Buffer.from(sig, 'utf-8')
  const b = Buffer.from(expectedSig, 'utf-8')
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      username?: string
      role?: 'admin' | 'user'
      exp?: number
    }
    if (!parsed.username || !parsed.exp || Date.now() > parsed.exp) return null
    const stillExists = store.users.find(u => u.username === parsed.username)
    if (!stillExists) return null
    return { username: stillExists.username, role: stillExists.role }
  } catch {
    return null
  }
}

export function buildSessionCookie(token: string): string {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000)
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`
}

export function buildClearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

export function listUsers(): Array<{ username: string; role: 'admin' | 'user'; createdAt: string }> {
  return loadStore().users.map(u => ({ username: u.username, role: u.role, createdAt: u.createdAt }))
}

export function createUser(username: string, password: string, role: 'admin' | 'user'): { ok: boolean; error?: string } {
  const cleanName = username.trim()
  if (!cleanName || cleanName.length < 2) return { ok: false, error: 'Tên đăng nhập tối thiểu 2 ký tự' }
  if (!password || password.length < 4) return { ok: false, error: 'Mật khẩu tối thiểu 4 ký tự' }

  const store = loadStore()
  if (store.users.some(u => u.username.toLowerCase() === cleanName.toLowerCase())) {
    return { ok: false, error: 'Tài khoản đã tồn tại' }
  }
  const salt = crypto.randomBytes(16).toString('hex')
  store.users.push({
    username: cleanName,
    role,
    salt,
    passwordHash: hashPassword(password, salt),
    createdAt: new Date().toISOString(),
  })
  saveStore(store)
  return { ok: true }
}

export function deleteUser(targetUsername: string, currentUsername: string): { ok: boolean; error?: string } {
  if (targetUsername.toLowerCase() === currentUsername.toLowerCase()) {
    return { ok: false, error: 'Không thể tự xóa tài khoản đang đăng nhập' }
  }
  const store = loadStore()
  const idx = store.users.findIndex(u => u.username.toLowerCase() === targetUsername.toLowerCase())
  if (idx === -1) return { ok: false, error: 'Không tìm thấy tài khoản' }
  store.users.splice(idx, 1)
  saveStore(store)
  return { ok: true }
}

export function changePassword(username: string, oldPassword: string, newPassword: string): { ok: boolean; error?: string } {
  if (!newPassword || newPassword.length < 4) return { ok: false, error: 'Mật khẩu mới tối thiểu 4 ký tự' }
  const store = loadStore()
  const user = store.users.find(u => u.username.toLowerCase() === username.toLowerCase())
  if (!user) return { ok: false, error: 'Không tìm thấy tài khoản' }
  if (!verifyPasswordHash(oldPassword, user.salt, user.passwordHash)) {
    return { ok: false, error: 'Mật khẩu cũ không đúng' }
  }
  const salt = crypto.randomBytes(16).toString('hex')
  user.salt = salt
  user.passwordHash = hashPassword(newPassword, salt)
  saveStore(store)
  return { ok: true }
}
