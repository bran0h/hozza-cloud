/** Every icon rule, with the uploaded assets available to point them at. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)

  const { data } = await adminDb(event)
    .from('file_type_icons')
    .select('id, match_type, match_value, icon_key, label, updated_at')
    .order('match_type')
    .order('match_value')

  return { rules: data ?? [] }
})
