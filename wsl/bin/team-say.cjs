#!/usr/bin/env node
const fs = require('fs')

const [sessionId, from, to, ...rest] = process.argv.slice(2)

function readStdin() {
  return new Promise((resolve) => {
    let data = ''
    process.stdin.setEncoding('utf-8')
    process.stdin.on('data', chunk => { data += chunk })
    process.stdin.on('end', () => resolve(data))
  })
}

async function main() {
  if (!sessionId || !from || !to || rest.length === 0) {
    console.error('Usage: node team-say.cjs <sessionId> <from> <to> <message | --stdin | --file path>')
    process.exit(1)
  }

  let content = ''
  if (rest[0] === '--stdin') {
    content = (await readStdin()).trim()
  } else if (rest[0] === '--file' && rest[1]) {
    content = fs.readFileSync(rest[1], 'utf-8').trim()
  } else {
    content = rest.join(' ').trim()
  }

  if (!content) {
    console.error('Empty message content')
    process.exit(1)
  }

  const port = process.env.ENSEMBLE_WSL_PORT || '23000'
  const url = `http://127.0.0.1:${port}/api/internal/say`

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, from, to, content }),
  })
  if (!res.ok) {
    const txt = await res.text()
    throw new Error(`HTTP ${res.status}: ${txt}`)
  }
  console.log(`Sent to ${to}`)
}

main().catch((err) => {
  console.error('team-say failed:', err.message)
  process.exit(1)
})
