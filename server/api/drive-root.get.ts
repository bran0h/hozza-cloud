/**
 * The id of the caller's own drive, or null for an account that has none.
 *
 * `/api/folders/root` answers this too, but along with the whole listing and
 * recursive folder sizes. The desktop uploader only needs somewhere to upload to.
 */
export default defineEventHandler(async (event): Promise<{ id: string | null }> => {
  const user = await requireCloud(event)
  return { id: (await isAdmin(event)) ? await ensureProvisioned(event, user) : null }
})
