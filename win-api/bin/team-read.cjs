#!/usr/bin/env node
// Pure Windows Node.js replacement for team-read.sh
const [sessionId, since] = process.argv.slice(2)

if (!sessionId) {
  console.error('Usage: node team-read.cjs <sessionId> [sinceIso]')
  process.exit(1)
}

const port = process.env.ENSEMBLE_WIN_PORT || '23100'
const qs = since ? `?since=${encodeURIComponent(since)}` : ''
const url = `http://127.0.0.1:${port}/api/sessions/${encodeURIComponent(sessionId)}/feed${qs}`

fetch(url)
  .then(async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    for (const m of data.messages || []) {
      console.log(`${m.from} -> ${m.to}: ${m.content}`)
    }
  })
  .catch((err) => {
    console.error('team-read failed:', err.message)
    process.exit(1)
  })
