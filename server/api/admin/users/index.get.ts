/** Every account, with what it is using. The admin panel's Users tab. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)

  const db = adminDb(event)
  const [{ data: profiles }, { data: seeds }] = await Promise.all([
    db
      .from('profiles')
      .select('id, email, full_name, avatar_url, role, quota_bytes, used_bytes, created_at')
      .order('created_at'),
    db.from('admin_emails').select('email'),
  ])

  const seeded = new Set((seeds ?? []).map((s: any) => s.email.toLowerCase()))

  return {
    users: (profiles ?? []).map((p: any) => ({
      ...p,
      quota_bytes: Number(p.quota_bytes),
      used_bytes: Number(p.used_bytes),
      /*
       * A seeded admin is promoted again by the login trigger on their next
       * sign-in, so demoting one in the UI would silently undo itself. Better
       * to say so than to offer a control that does not stick.
       */
      seeded_admin: seeded.has(String(p.email).toLowerCase()),
    })),
  }
})
