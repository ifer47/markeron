import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildStarsBadge, formatStars } from './lib/stars-badge.mjs'

test('formatStars matches shields.io rounding', () => {
  const cases = [
    [0, '0'],
    [999, '999'],
    [1000, '1k'],
    [1342, '1.3k'],
    [1500, '1.5k'],
    [37331, '37k'],
    [15310668, '15M'],
  ]
  for (const [input, expected] of cases) {
    assert.equal(formatStars(input), expected, `${input} should format as ${expected}`)
  }
  assert.throws(() => formatStars(-1), /Invalid star count/)
  assert.throws(() => formatStars(Number.NaN), /Invalid star count/)
})

test('buildStarsBadge emits the shields endpoint schema', () => {
  assert.deepEqual(buildStarsBadge({ stargazers_count: 1342 }), {
    schemaVersion: 1,
    label: 'Stars',
    message: '1.3k',
  })
  assert.throws(() => buildStarsBadge({}), /Unexpected stargazers_count/)
  assert.throws(() => buildStarsBadge({ stargazers_count: -5 }), /Unexpected stargazers_count/)
})

async function startApi(handler) {
  const server = createServer(handler)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address()
  return { server, url: `http://127.0.0.1:${port}` }
}

function startCli(args, env) {
  const child = spawn(process.execPath, ['scripts/generate-stars-badge.mjs', ...args], {
    env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', ...env },
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  return new Promise((resolve) => child.on('close', (status) => resolve({ status, stdout, stderr })))
}

test('CLI writes stars badge JSON from repo metadata', async (t) => {
  const requested = []
  const { server, url } = await startApi((req, res) => {
    requested.push(req.url)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ stargazers_count: 1342 }))
  })
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })

  const dir = mkdtempSync(join(tmpdir(), 'stars-badge-'))
  const out = join(dir, 'stars.json')
  const result = await startCli([out, 'ifer47/markeron'], { GITHUB_API_URL: url })

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(requested, ['/repos/ifer47/markeron'])
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), {
    schemaVersion: 1,
    label: 'Stars',
    message: '1.3k',
  })
  assert.match(result.stdout, /1342 stars for ifer47\/markeron/)

  rmSync(dir, { recursive: true, force: true })
})

test('CLI fails without writing a badge when the API errors', async (t) => {
  const { server, url } = await startApi((req, res) => {
    res.writeHead(502, { 'content-type': 'application/json' })
    res.end('{"message":"bad gateway"}')
  })
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })

  const dir = mkdtempSync(join(tmpdir(), 'stars-badge-'))
  const out = join(dir, 'stars.json')
  const result = await startCli([out, 'ifer47/markeron'], { GITHUB_API_URL: url })

  assert.equal(result.status, 1)
  assert.match(result.stderr, /GitHub API returned 502/)
  assert.equal(existsSync(out), false)

  rmSync(dir, { recursive: true, force: true })
})
