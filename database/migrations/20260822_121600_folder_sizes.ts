import { type Kysely, sql } from 'kysely'

/**
 * Recursive size of every direct child of a folder, in one round trip.
 *
 * The obvious implementation — a query per subfolder — turns a listing of 30
 * folders into 30 queries. This aggregates them together, and leans on
 * `folders_ancestors_gin` so finding a subtree is an index lookup rather than a
 * recursive walk.
 *
 * Only `ready` files count: a reserved-but-never-uploaded row has no bytes in
 * R2 behind it, so counting it would overstate the folder.
 *
 * `security definer` skips per-row RLS on what could be a large join, so the
 * permission check is done once, up front, against the parent. If the caller
 * cannot read the parent the function returns no rows at all — and every
 * descendant of a readable folder is readable by definition (shares inherit
 * downward), so there is nothing extra to leak.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    create or replace function public.folder_child_sizes(p_parent_id uuid)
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
        and public.can_read_folder(p_parent_id)
      group by c.id;
    $$
  `.execute(db)

  // Same aggregate for a single folder, used for the current folder's own total.
  await sql`
    create or replace function public.folder_size(p_folder_id uuid)
    returns table (size_bytes bigint, file_count bigint)
    language sql stable security definer set search_path = public, pg_temp as $$
      select
        coalesce(sum(f.size_bytes), 0)::bigint,
        count(f.id)::bigint
      from public.folders d
      left join public.files f
        on f.folder_id = d.id
       and f.deleted_at is null
       and f.status = 'ready'
      where d.deleted_at is null
        and (d.id = p_folder_id or p_folder_id = any (d.ancestor_ids))
        and public.can_read_folder(p_folder_id);
    $$
  `.execute(db)

  await sql`
    grant execute on function public.folder_child_sizes(uuid) to authenticated;
    grant execute on function public.folder_size(uuid)        to authenticated;
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`drop function if exists public.folder_child_sizes(uuid)`.execute(db)
  await sql`drop function if exists public.folder_size(uuid)`.execute(db)
}
