/**
 * Pure helpers for the README download counter.
 *
 * Formatting mirrors shields.io so the badge looks the same whether the number
 * is rendered by shields or read straight out of the JSON.
 */

const UNITS = ['k', 'M', 'G', 'T']

/**
 * Format a download count the way shields.io renders it: 999 → "999",
 * 37331 → "37k", 55714645 → "56M". Values of ten units or more drop the
 * decimal (they round to an integer); smaller ones keep one.
 */
export function formatDownloads(downloads) {
  if (!Number.isFinite(downloads) || downloads < 0) {
    throw new Error(`Invalid download count: ${downloads}`)
  }
  if (downloads < 1000) return String(downloads)

  let value = downloads
  let unit = ''
  for (const next of UNITS) {
    value /= 1000
    unit = next
    if (value < 1000) break
  }
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10
  return `${rounded}${unit}`
}

/**
 * Downloads across every asset of every published release.
 *
 * Drafts are skipped: only maintainers can see them, so they are not something
 * visitors could have downloaded.
 */
export function sumDownloads(releases) {
  let total = 0
  for (const release of releases) {
    if (release?.draft) continue
    for (const asset of release?.assets ?? []) total += asset?.download_count ?? 0
  }
  return total
}

/** Badge JSON in the shields.io endpoint schema (https://shields.io/badges/endpoint-badge). */
export function buildBadge(releases) {
  return {
    schemaVersion: 1,
    label: 'downloads',
    message: formatDownloads(sumDownloads(releases)),
    color: 'brightgreen',
  }
}
