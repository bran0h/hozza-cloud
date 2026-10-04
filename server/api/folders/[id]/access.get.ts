/**
 * Cheap "do I still have this folder?" probe, polled by an open tab.
 *
 * Access is not a fact the browser can cache: the owner can revoke a share, or
 * trash the folder, while someone is looking at it. Without this the tab keeps
 * showing a listing that no longer exists and only finds out when an action
 * fails.
 *
 * It answers 200 either way. A revoked share and an unreachable server must not
 * look the same to the client — a dropped connection is not a loss of access,
 * and telling someone they have been removed because their wifi blinked is
 * worse than saying nothing.
 */
export default defineEventHandler(async (event) => {
  await requireCloud(event)
  const folderId = getRouterParam(event, 'id')!

  // Not a real folder yet — the caller's own root, resolved per request.
  if (folderId === 'root') return { ok: true, permission: null }

  const permission = await folderPermission(event, folderId)
  return { ok: Boolean(permission), permission: permission ?? null }
})
