#!/usr/bin/env node
/**
 * Write the shields.io endpoint badge JSON that the README star counter reads.
 *
 * shields.io's built-in `github/stars/<owner>/<repo>` badge periodically
 * returns "invalid" when it hits GitHub API rate limits or transient errors
 * and caches that response. Generating docs/stars.json at Pages deploy time
 * uses the workflow's GITHUB_TOKEN and keeps the last good value on API errors.
 *
 * Usage:
 *   node scripts/generate-stars-badge.mjs <output-file> [owner/repo]
 *
 * Env:
 *   GITHUB_TOKEN       optional, raises the API rate limit (set in CI)
 *   GITHUB_API_URL     optional, defaults to https://api.github.com
 *   GITHUB_REPOSITORY  optional, fallback for [owner/repo]
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { buildStarsBadge } from './lib/stars-badge.mjs'

const [outputFile, repoArg] = process.argv.slice(2)
if (!outputFile) {
  console.error('Usage: node scripts/generate-stars-badge.mjs <output-file> [owner/repo]')
  process.exit(1)
}

const repo = repoArg || process.env.GITHUB_REPOSITORY || 'ifer47/markeron'
const apiUrl = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '')
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN

async function fetchRepo(repo) {
  const response = await fetch(`${apiUrl}/repos/${repo}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  })
  if (!response.ok) {
    throw new Error(`GitHub API returned ${response.status} for ${repo}`)
  }
  return response.json()
}

try {
  const payload = await fetchRepo(repo)
  const badge = buildStarsBadge(payload)
  const path = resolve(outputFile)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(badge, null, 2)}\n`, 'utf8')
  console.log(`Wrote ${outputFile}: ${badge.message} (${payload.stargazers_count} stars for ${repo})`)
} catch (error) {
  console.error(`Failed to generate the stars badge: ${error.message}`)
  // Set the code instead of calling process.exit(): exiting with undici
  // sockets still closing trips a libuv assertion on Windows runners, which
  // buries the real error under a crash report.
  process.exitCode = 1
}
