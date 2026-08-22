import type { H3Event } from 'h3'

const DEFAULTS = {
  max_upload_bytes: 5_368_709_120,
  multipart_threshold_bytes: 104_857_600,
  default_quota_bytes: 21_474_836_480,
  trash_retention_days: 30,
  signup_mode: 'invite_only',
} as const

type SettingKey = keyof typeof DEFAULTS

let cache: Record<string, unknown> | null = null
let cachedAt = 0
const TTL_MS = 60_000

/** Settings change rarely; a short TTL keeps them off the hot upload path. */
export async function getSettings(event: H3Event): Promise<Record<string, any>> {
  if (cache && Date.now() - cachedAt < TTL_MS) return cache

  const { data } = await adminDb(event).from('app_settings').select('key, value')
  cache = { ...DEFAULTS }
  for (const row of data ?? []) cache[row.key] = row.value
  cachedAt = Date.now()
  return cache
}

export async function getSetting<K extends SettingKey>(
  event: H3Event,
  key: K,
): Promise<(typeof DEFAULTS)[K]> {
  const all = await getSettings(event)
  return (all[key] ?? DEFAULTS[key]) as (typeof DEFAULTS)[K]
}

export function invalidateSettings() {
  cache = null
}
