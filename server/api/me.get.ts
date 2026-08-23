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
    .select('id, email, full_name, avatar_url, role, quota_bytes, used_bytes')
    .eq('id', user.id)
    .maybeSingle()

  if (!data) return { id: user.id, email: user.email, role: 'user', quotaBytes: 0, usedBytes: 0 }

  return {
    id: data.id,
    email: data.email,
    fullName: data.full_name,
    avatarUrl: data.avatar_url,
    role: data.role,
    quotaBytes: Number(data.quota_bytes),
    usedBytes: Number(data.used_bytes),
  }
})
