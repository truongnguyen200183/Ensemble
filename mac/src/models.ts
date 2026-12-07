import fs from 'fs'
import path from 'path'
import { ROOT_DIR } from './config'

export interface ModelPreset {
  id: string
  name: string
  label?: string
  group?: string
  desc?: string
  layer?: string
  cli: 'agy' | 'claude'
  icon?: string
  color?: string
  info?: Record<string, unknown>
}

const MODELS_FILE = path.join(ROOT_DIR, 'models.json')

const FALLBACK_MODELS: ModelPreset[] = [
  { id: 'gemini-4-hydrogen-medium', name: 'GG - Gemini 4 Hydrogen (Medium)', cli: 'agy', layer: 'Tier 2' },
  { id: 'gemini-4-neon-medium', name: 'GG - Gemini 4 Neon (Medium)', cli: 'agy', layer: 'Tier 2' },
  { id: 'gemini-3.8-flash-high', name: 'GG - Gemini 3.8 Flash High', cli: 'agy', layer: 'Tier 1' },
  { id: 'gemini-3.8-flash-low', name: 'GG - Gemini 3.8 Flash Low', cli: 'agy', layer: 'Tier 3' },
  { id: 'cc-opus-medium', name: 'CL - Claude Opus (Medium)', cli: 'claude', layer: 'Tier 1' },
  { id: 'cc-sonnet-medium', name: 'CL - Claude Sonnet (Medium)', cli: 'claude', layer: 'Tier 2' },
  { id: 'cc-haiku-medium', name: 'CL - Claude Haiku (Medium)', cli: 'claude', layer: 'Tier 2' },
]

export function loadModelsCatalog(): ModelPreset[] {
  try {
    if (fs.existsSync(MODELS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MODELS_FILE, 'utf-8'))
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as ModelPreset[]
      }
    }
  } catch {}
  return FALLBACK_MODELS
}

export function saveModelsCatalog(models: ModelPreset[]): void {
  fs.writeFileSync(MODELS_FILE, JSON.stringify(models, null, 2), 'utf-8')
}

export const MODEL_PRESETS: ModelPreset[] = loadModelsCatalog()
