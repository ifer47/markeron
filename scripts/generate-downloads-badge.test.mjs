import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBadge, formatDownloads, sumDownloads } from './lib/downloads-badge.mjs'

function release(assets, extra = {}) {
  return { draft: false, assets, ...extra }
}

test('formatDownloads matches shields.io rounding', () => {
  const cases = [
    [0, '0'],
    [999, '999'],
    [1000, '1k'],
    [1500, '1.5k'],
    [37331, '37k'],
    [44148, '44k'],
    [15310668, '15M'],
    [55714645, '56M'],
    [122710323, '123M'],
  ]
  for (const [input, expected] of cases) {
    assert.equal(formatDownloads(input), expected, `${input} should format as ${expected}`)
  }
  assert.throws(() => formatDownloads(-1), /Invalid download count/)
  assert.throws(() => formatDownloads(Number.NaN), /Invalid download count/)
})

test('sumDownloads adds every asset and skips drafts', () => {
  const releases = [
    release([{ download_count: 100 }, { download_count: 20 }]),
    release([{ download_count: 7 }]),
    release([{ download_count: 9999 }], { draft: true }),
    release([]),
    release(undefined),
  ]
  assert.equal(sumDownloads(releases), 127)
  assert.equal(sumDownloads([]), 0)
})

test('buildBadge emits the shields endpoint schema', () => {
  assert.deepEqual(buildBadge([release([{ download_count: 44148 }])]), {
    schemaVersion: 1,
    label: 'downloads',
    message: '44k',
    color: 'brightgreen',
  })
})

async function startApi(handler) {
  const server = createServer(handler)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address()
  return { server, url: `http://127.0.0.1:${port}` }
}

function startCli(args, env) {
  const child = spawn(process.execPath, ['scripts/generate-downloads-badge.mjs', ...args], {
    env: { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', ...env },
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  const done = new Promise((resolve) => child.on('close', (status) => resolve({ status, stdout, stderr })))
  return done
}

test('CLI sums every release page, not just the first 100', async (t) => {
  // A full first page makes the script paginate; the second page proves the
  // total is not truncated the way the shields.io badge is.
  const pages = {
    1: Array.from({ length: 100 }, () => release([{ download_count: 1 }])),
    2: [release([{ download_count: 5 }]), release([{ download_count: 5 }])],
  }
  const requested = []
  const { server, url } = await startApi((req, res) => {
    const page = Number(new URL(req.url, 'http://localhost').searchParams.get('page') ?? '1')
    requested.push(page)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(pages[page] ?? []))
  })
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })

  const dir = mkdtempSync(join(tmpdir(), 'downloads-badge-'))
  const out = join(dir, 'downloads.json')
  const result = await startCli([out, 'ifer47/markeron'], { GITHUB_API_URL: url })

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(requested, [1, 2])
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), {
    schemaVersion: 1,
    label: 'downloads',
    message: '110',
    color: 'brightgreen',
  })
  assert.match(result.stdout, /110 downloads across 102 releases/)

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

  const dir = mkdtempSync(join(tmpdir(), 'downloads-badge-'))
  const out = join(dir, 'downloads.json')
  const result = await startCli([out, 'ifer47/markeron'], { GITHUB_API_URL: url })

  assert.equal(result.status, 1)
  assert.match(result.stderr, /GitHub API returned 502/)
  assert.equal(existsSync(out), false)

  rmSync(dir, { recursive: true, force: true })
})
