import { z } from 'zod'
import type { SETTING_DEFAULTS } from '~~/server/utils/settings'
import { invalidateSettings } from '~~/server/utils/settings'

const GIB = 1024 ** 3

/**
 * Per-key validation, not a generic key/value write.
 *
 * These values gate uploads and deletion. A quota accidentally saved as a
 * string, or a retention of 0 days, would either break every upload or empty
 * the trash immediately — and the failure would show up far from here.
 */
const SCHEMAS = {
  max_upload_bytes: z
    .number()
    .int()
    .min(1024 * 1024)
    .max(5 * 1024 * GIB),
  multipart_threshold_bytes: z
    .number()
    .int()
    .min(5 * 1024 * 1024)
    .max(1024 * GIB),
  default_quota_bytes: z
    .number()
    .int()
    .min(0)
    .max(1024 * GIB),
  trash_retention_days: z.number().int().min(1).max(3650),
  signup_mode: z.enum(['invite_only', 'open']),
} satisfies Record<keyof typeof SETTING_DEFAULTS, z.ZodTypeAny>

const Body = z.object({
  key: z.enum(Object.keys(SCHEMAS) as [keyof typeof SCHEMAS]),
  value: z.unknown(),
})

export default defineEventHandler(async (event) => {
  const actor = await requireAdmin(event)
  const { key, value } = await parseBody(event, Body)

  const parsed = SCHEMAS[key].safeParse(value)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: `${key}: ${parsed.error.issues[0]?.message ?? 'invalid value'}`,
    })
  }

  const { error } = await adminDb(event)
    .from('app_settings')
    .upsert(
      {
        key,
        value: parsed.data as never,
        updated_by: actor.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' },
    )
  if (error) throw createError({ statusCode: 500, message: error.message })

  // The read path caches for a minute; without this the change looks ignored.
  invalidateSettings()
  await audit(event, 'settings.update', 'setting', key, { value: parsed.data as never })

  return { ok: true, key, value: parsed.data }
})
