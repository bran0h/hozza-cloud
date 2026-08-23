/** Removes a rule. The files it pointed at are left alone. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const id = getRouterParam(event, 'id')!

  const { data: rule } = await adminDb(event)
    .from('file_type_icons')
    .select('match_type, match_value')
    .eq('id', id)
    .maybeSingle()

  if (!rule) throw createError({ statusCode: 404, message: 'No such rule' })

  const { error } = await adminDb(event).from('file_type_icons').delete().eq('id', id)
  if (error) throw createError({ statusCode: 500, message: error.message })

  await audit(event, 'icon.rule.delete', 'icon', id, {
    match: `${rule.match_type}:${rule.match_value}`,
  })

  return { ok: true }
})
