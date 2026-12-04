/**
 * Default save-dialog name for a pinned image, in the user's local time:
 * `MarkerOn-pin-YYYYMMDD-HHmmss.png`.
 *
 * Built in the webview because `Date` already uses the system timezone; Rust's
 * `time` crate cannot read local time reliably once Tauri's runtime is threaded.
 */
export function pinFileName(date: Date = new Date()): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  const stamp =
    `${pad(date.getFullYear(), 4)}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `MarkerOn-pin-${stamp}.png`
}
