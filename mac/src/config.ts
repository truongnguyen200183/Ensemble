import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT_DIR = path.resolve(__dirname, '..')
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public')
export const BIN_DIR = path.join(ROOT_DIR, 'bin')
const ENV_FILE = path.join(ROOT_DIR, '.env')

function loadEnvFile(filePath: string): void {
  if (!fs.existsSync(filePath)) return
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue

    const key = line.slice(0, eqIdx).trim()
    let value = line.slice(eqIdx + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    if (process.env[key] === undefined) {
      process.env[key] = value
    }
  }
}

loadEnvFile(ENV_FILE)

export const config = {
  port: Number(process.env.ENSEMBLE_MAC_PORT || 23100),
  host: (process.env.ENSEMBLE_MAC_HOST || '127.0.0.1').trim(),
  apiKey: (process.env.ENSEMBLE_MAC_API_KEY || '').trim(),
  corsOrigin: (process.env.ENSEMBLE_MAC_CORS_ORIGIN || '*').trim(),
  dataDir: (process.env.ENSEMBLE_MAC_DATA_DIR || path.join(os.homedir(), '.ensemble-mac')).trim(),
  mongodbUri: (process.env.ENSEMBLE_MAC_MONGODB_URI || process.env.MONGODB_URI || '').trim(),
  mongodbDb: (process.env.ENSEMBLE_MAC_MONGODB_DB || 'ensemble_mac').trim(),
  envFilePath: fs.existsSync(ENV_FILE) ? ENV_FILE : null,
} as const
