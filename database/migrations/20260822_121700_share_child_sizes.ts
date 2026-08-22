import { type Kysely, sql } from 'kysely'

/**
 * Ungated twin of `folder_child_sizes`, for public-share listings.
 *
 * Share routes run with the service role, so `auth.uid()` is NULL and the
 * gated version's `can_read_folder()` check rejects everything — it would
 * silently return zeroes. The authorisation for these calls happens earlier,
 * in `resolveShare` + `assertFolderInShare`.
 *
 * Because it has no gate of its own, EXECUTE is granted to `service_role`
 * ONLY. Exposed to `authenticated` it would let any signed-in user read the
 * size of any folder in the system.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    create or replace function public.share_child_sizes(p_parent_id uuid)
    returns table (folder_id uuid, size_bytes bigint, file_count bigint)
    language sql stable security definer set search_path = public, pg_temp as $$
      select
        c.id,
        coalesce(sum(f.size_bytes), 0)::bigint,
        count(f.id)::bigint
      from public.folders c
      left join public.folders d
        on d.deleted_at is null
       and (d.id = c.id or c.id = any (d.ancestor_ids))
      left join public.files f
        on f.folder_id = d.id
       and f.deleted_at is null
       and f.status = 'ready'
      where c.parent_id = p_parent_id
        and c.deleted_at is null
      group by c.id;
    $$
  `.execute(db)

  await sql`
    revoke all on function public.share_child_sizes(uuid) from public, anon, authenticated;
    grant execute on function public.share_child_sizes(uuid) to service_role;
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`drop function if exists public.share_child_sizes(uuid)`.execute(db)
}
