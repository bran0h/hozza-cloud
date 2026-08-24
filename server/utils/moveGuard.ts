import type { H3Event } from 'h3'

/**
 * Refuses a folder move that would create a cycle.
 *
 * `folders.ancestor_ids` is maintained by a trigger that walks up the parent
 * chain. Moving a folder inside its own subtree makes that walk never
 * terminate — the folder becomes its own ancestor, and every query that relies
 * on the chain (permissions, sizes, breadcrumbs, share scoping) is wrong from
 * then on, with no obvious symptom until something loops.
 *
 * Neither PATCH endpoint checked for it: they rejected `dest === self` but not
 * `dest inside self`.
 */
export async function assertMoveIsAcyclic(
  event: H3Event,
  folderId: string,
  destinationId: string,
): Promise<void> {
  if (folderId === destinationId) {
    throw createError({ statusCode: 400, message: 'A folder cannot contain itself' })
  }

  const { data: destination } = await adminDb(event)
    .from('folders')
    .select('ancestor_ids')
    .eq('id', destinationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!destination) {
    throw createError({ statusCode: 404, message: 'Destination folder not found' })
  }

  if ((destination.ancestor_ids ?? []).includes(folderId)) {
    throw createError({
      statusCode: 400,
      message: 'A folder cannot be moved into one of its own subfolders',
    })
  }
}
