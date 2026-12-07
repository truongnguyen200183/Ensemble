export interface ModelPreset {
  id: string
  label: string
  cli: 'agy' | 'claude'
}

export const MODEL_PRESETS: ModelPreset[] = [
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)', cli: 'agy' },
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)', cli: 'agy' },
  { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash High', cli: 'agy' },
  { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash Low', cli: 'agy' },
  { id: 'cc-opus-medium', label: 'Claude Opus (Medium)', cli: 'claude' },
  { id: 'cc-sonnet-medium', label: 'Claude Sonnet (Medium)', cli: 'claude' },
  { id: 'cc-haiku-medium', label: 'Claude Haiku (Medium)', cli: 'claude' },
]
