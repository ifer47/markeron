#!/usr/bin/env node
/**
 * Write the shields.io endpoint badge JSON that the README download counter reads.
 *
 * shields.io's own `github/downloads/<owner>/<repo>/total` badge only sums the
 * 100 newest releases: it asks the GitHub API for `per_page=500`, GitHub caps
 * that at 100, and the service never paginates. MarkerOn ships several releases
 * a day, so a release with hundreds of downloads keeps sliding out of that
 * window and the badge counts *down* while installs keep growing. Summing every
 * page here keeps the README number monotonic.
 *
 * Usage:
 *   node scripts/generate-downloads-badge.mjs <output-file> [owner/repo]
 *
 * Env:
 *   GITHUB_TOKEN       optional, raises the API rate limit (set in CI)
 *   GITHUB_API_URL     optional, defaults to https://api.github.com
 *   GITHUB_REPOSITORY  optional, fallback for [owner/repo]
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { buildBadge, sumDownloads } from './lib/downloads-badge.mjs'

const PAGE_SIZE = 100
const MAX_PAGES = 20

const [outputFile, repoArg] = process.argv.slice(2)
if (!outputFile) {
  console.error('Usage: node scripts/generate-downloads-badge.mjs <output-file> [owner/repo]')
  process.exit(1)
}

const repo = repoArg || process.env.GITHUB_REPOSITORY || 'ifer47/markeron'
const apiUrl = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '')
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN

async function fetchAllReleases(repo) {
  const releases = []
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await fetch(`${apiUrl}/repos/${repo}/releases?per_page=${PAGE_SIZE}&page=${page}`, {
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    })
    if (!response.ok) {
      throw new Error(`GitHub API returned ${response.status} for ${repo} releases page ${page}`)
    }
    const batch = await response.json()
    if (!Array.isArray(batch)) {
      throw new Error(`Unexpected GitHub API payload for ${repo} releases page ${page}`)
    }
    releases.push(...batch)
    if (batch.length < PAGE_SIZE) return releases
  }
  throw new Error(`More than ${MAX_PAGES * PAGE_SIZE} releases for ${repo}; raise MAX_PAGES`)
}

try {
  const releases = await fetchAllReleases(repo)
  const badge = buildBadge(releases)
  const path = resolve(outputFile)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(badge, null, 2)}\n`, 'utf8')
  const downloads = sumDownloads(releases)
  console.log(`Wrote ${outputFile}: ${badge.message} (${downloads} downloads across ${releases.length} releases)`)
} catch (error) {
  console.error(`Failed to generate the downloads badge: ${error.message}`)
  // Set the code instead of calling process.exit(): exiting with undici
  // sockets still closing trips a libuv assertion on Windows runners, which
  // buries the real error under a crash report.
  process.exitCode = 1
}
