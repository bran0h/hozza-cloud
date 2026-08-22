/** Shared between the Nuxt app and the Nitro server. */

export function formatBytes(bytes: number | string): string {
  let n = Number(bytes)
  if (!Number.isFinite(n) || n < 0) return '—'

  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${n.toFixed(i === 0 ? 0 : n < 10 ? 1 : 0)} ${units[i]}`
}
