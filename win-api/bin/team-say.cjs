#!/usr/bin/env node
// Pure Windows Node.js replacement for team-say.sh (no bash, no fcntl)
const [sessionId, from, to, ...rest] = process.argv.slice(2)
const content = rest.join(' ').trim()

if (!sessionId || !from || !to || !content) {
  console.error('Usage: node team-say.cjs <sessionId> <from> <to> <message>')
  process.exit(1)
}

const port = process.env.ENSEMBLE_WIN_PORT || '23100'
const url = `http://127.0.0.1:${port}/api/internal/say`

fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ sessionId, from, to, content }),
})
  .then(async (res) => {
    if (!res.ok) {
      const txt = await res.text()
      throw new Error(`HTTP ${res.status}: ${txt}`)
    }
    console.log(`Sent to ${to}`)
  })
  .catch((err) => {
    console.error('team-say failed:', err.message)
    process.exit(1)
  })
