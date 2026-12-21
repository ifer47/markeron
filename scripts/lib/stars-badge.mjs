/**
 * Pure helpers for the README star counter.
 *
 * Formatting mirrors shields.io so the badge looks the same as the built-in
 * `github/stars` badge without depending on shields.io's shared GitHub API
 * quota (which periodically returns "invalid").
 */

const UNITS = ['k', 'M', 'G', 'T']

/**
 * Format a star count the way shields.io renders it: 999 → "999",
 * 1342 → "1.3k", 37331 → "37k". Values of ten units or more drop the
 * decimal; smaller ones keep one.
 */
export function formatStars(stars) {
  if (!Number.isFinite(stars) || stars < 0) {
    throw new Error(`Invalid star count: ${stars}`)
  }
  if (stars < 1000) return String(stars)

  let value = stars
  let unit = ''
  for (const next of UNITS) {
    value /= 1000
    unit = next
    if (value < 1000) break
  }
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10
  return `${rounded}${unit}`
}

/** Badge JSON in the shields.io endpoint schema (https://shields.io/badges/endpoint-badge). */
export function buildStarsBadge(repo) {
  const count = repo?.stargazers_count
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`Unexpected stargazers_count in GitHub API payload: ${count}`)
  }
  return {
    schemaVersion: 1,
    label: 'Stars',
    message: formatStars(count),
  }
}
