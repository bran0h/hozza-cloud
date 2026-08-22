import { PRESIGN_TTL } from '~~/shared/constants'

/**
 * The icon rule set, resolved client-side against each file.
 *
 * Sending the rules once and matching in the browser avoids a per-row SQL call
 * on every folder listing, and the set is small and changes rarely.
 */
export default defineEventHandler(async (event) => {
  await requireUser(event)

  const { data } = await adminDb(event)
    .from('file_type_icons')
    .select('match_type, match_value, icon_key')

  const rules = { extension: {}, mime: {}, mime_prefix: {} } as Record<
    string,
    Record<string, string>
  >
  for (const row of data ?? []) {
    rules[row.match_type]![String(row.match_value).toLowerCase()] = row.icon_key
  }

  setResponseHeader(event, 'Cache-Control', `private, max-age=${PRESIGN_TTL.preview}`)
  return { rules, fallback: '/icons/filetypes/generic.svg' }
})
