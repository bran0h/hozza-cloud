import { SETTING_DEFAULTS } from '~~/server/utils/settings'

/** Current values plus the built-in defaults, so the UI can show both. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { data } = await adminDb(event).from('app_settings').select('key, value, updated_at')

  const stored = new Map((data ?? []).map((r: any) => [r.key, r]))
  return {
    settings: Object.entries(SETTING_DEFAULTS).map(([key, fallback]) => ({
      key,
      value: stored.get(key)?.value ?? fallback,
      default: fallback,
      overridden: stored.has(key),
      updated_at: stored.get(key)?.updated_at ?? null,
    })),
  }
})
