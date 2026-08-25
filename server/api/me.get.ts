/**
 * The caller's own profile.
 *
 * The role is not in the JWT — it lives in `profiles` and can change while a
 * session is open — so the client has no way to know whether to offer the admin
 * area without asking.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)

  const { data } = await adminDb(event)
    .from('profiles')
    .select('id, email, full_name, avatar_url, role')
    .eq('id', user.id)
    .maybeSingle()

  if (!data) return { id: user.id, email: user.email, role: 'user', quotaBytes: 0, usedBytes: 0 }

  // Bytes queued for permanent deletion are already spoken for, so they do not
  // count against the person who deleted them.
  const { usedBytes, quotaBytes } = await usageFor(event, user.id)

  return {
    id: data.id,
    email: data.email,
    fullName: data.full_name,
    avatarUrl: data.avatar_url,
    role: data.role,
    quotaBytes,
    usedBytes,
  }
})
