import { z } from 'zod'

const Body = z.object({
  matchType: z.enum(['extension', 'mime', 'mime_prefix']),
  /** `png`, `image/png`, or `image` — lowercased, since matching is too. */
  matchValue: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-z0-9][a-z0-9+.\-/]*$/i, 'Use letters, digits and . + - / only'),
  iconKey: z.string().trim().min(1).max(300),
  label: z.string().trim().max(120).optional(),
})

/**
 * Creates or replaces one rule.
 *
 * Upsert rather than insert: there is a unique constraint on (match_type,
 * match_value) and "set the icon for .psd" is the same intent whether or not a
 * rule for .psd already exists.
 */
export default defineEventHandler(async (event) => {
  const actor = await requireAdmin(event)
  const body = await parseBody(event, Body)

  // Only our own assets: an icon_key pointing at another origin would have
  // every folder listing fetch from it.
  if (!/^\/(icons|api\/icons)\//.test(body.iconKey)) {
    throw createError({ statusCode: 400, message: 'Icons must be served from this app' })
  }

  const { data, error } = await adminDb(event)
    .from('file_type_icons')
    .upsert(
      {
        match_type: body.matchType,
        match_value: body.matchValue.toLowerCase(),
        icon_key: body.iconKey,
        label: body.label ?? null,
        updated_by: actor.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'match_type,match_value' },
    )
    .select('id')
    .single()

  if (error) throw createError({ statusCode: 500, message: error.message })

  await audit(event, 'icon.rule', 'icon', data.id, {
    match: `${body.matchType}:${body.matchValue}`,
    icon: body.iconKey,
  })

  return { id: data.id }
})
