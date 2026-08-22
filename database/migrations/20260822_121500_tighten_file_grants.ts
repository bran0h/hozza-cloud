import { type Kysely, sql } from 'kysely'

/**
 * `files` rows are now created exclusively by the upload handshake in
 * `/api/folders/:id/uploads`, which checks the size limit and the user's quota
 * before minting a presigned URL, and by `/api/files/:id/complete`, which HEADs
 * the object in R2 before marking it ready.
 *
 * Leaving INSERT with the client would route around all of that: a caller could
 * create rows claiming `status = 'ready'` for objects that were never uploaded,
 * or spam phantom entries into any folder shared with them for upload.
 *
 * Soft delete stays client-side — it is an UPDATE of `deleted_at`, already
 * covered by the column grant in 121400.
 *
 * `folder_shares` INSERT moves server-side for a different reason: public share
 * tokens must come from a CSPRNG and passwords must be hashed, neither of which
 * can be enforced from the browser.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    revoke insert, delete on public.files         from authenticated;
    revoke insert         on public.folder_shares from authenticated;
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    grant insert, delete on public.files         to authenticated;
    grant insert         on public.folder_shares to authenticated;
  `.execute(db)
}
