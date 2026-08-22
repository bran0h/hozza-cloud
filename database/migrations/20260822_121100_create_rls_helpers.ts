import { type Kysely, sql } from 'kysely'

/**
 * Every helper here is `security definer`.
 *
 * That is not a convenience: a policy on `folders` that calls a function which
 * selects from `folders` recurses infinitely under RLS. `security definer` runs
 * the body as the owner, bypassing RLS inside the function and breaking the
 * cycle. `set search_path` is mandatory alongside it — without it a caller can
 * shadow `public` and hijack the definer's privileges.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    create or replace function public.is_admin()
    returns boolean
    language sql stable security definer set search_path = public, pg_temp as $$
      select exists (
        select 1 from public.profiles
         where id = (select auth.uid()) and role = 'admin'
      );
    $$
  `.execute(db)

  // Returns 'owner' | 'upload' | 'read' | null.
  // Shares inherit downward: a share on /Photos also covers /Photos/2026/Summer.
  //
  // auth.uid() is wrapped in (select ...) throughout. The bare call is volatile
  // per-row; the subquery form is evaluated once per statement, which is a large
  // difference on a folder listing.
  await sql`
    create or replace function public.folder_permission(p_folder_id uuid)
    returns text
    language sql stable security definer set search_path = public, pg_temp as $$
      with me as (
        select (select auth.uid()) as uid,
               lower((select auth.jwt() ->> 'email')) as email
      ),
      target as (
        select f.owner_id, f.ancestor_ids || f.id as chain
          from public.folders f
         where f.id = p_folder_id and f.deleted_at is null
      ),
      shared as (
        select max(case when s.permission = 'upload' then 2 else 1 end) as lvl
          from public.folder_shares s, target t, me
         where s.folder_id = any (t.chain)
           and s.audience = 'email'
           and s.email = me.email
           and s.revoked_at is null
           and (s.expires_at is null or s.expires_at > now())
      )
      select case
        when not exists (select 1 from target)          then null
        when (select uid from me) is null               then null
        when (select owner_id from target) = (select uid from me) then 'owner'
        when public.is_admin()                          then 'owner'
        when (select lvl from shared) = 2               then 'upload'
        when (select lvl from shared) = 1               then 'read'
        else null
      end;
    $$
  `.execute(db)

  await sql`
    create or replace function public.can_read_folder(p_folder_id uuid)
    returns boolean
    language sql stable security definer set search_path = public, pg_temp as $$
      select public.folder_permission(p_folder_id) is not null;
    $$
  `.execute(db)

  await sql`
    create or replace function public.can_write_folder(p_folder_id uuid)
    returns boolean
    language sql stable security definer set search_path = public, pg_temp as $$
      select public.folder_permission(p_folder_id) in ('owner', 'upload');
    $$
  `.execute(db)

  // Icon resolution, most specific match first. Lives in SQL so a folder
  // listing can select the icon alongside each row instead of round-tripping.
  await sql`
    create or replace function public.resolve_file_icon(p_mime text, p_ext citext)
    returns text
    language sql stable security definer set search_path = public, pg_temp as $$
      select icon_key from public.file_type_icons
       where (match_type = 'extension'  and match_value = p_ext)
          or (match_type = 'mime'       and match_value = p_mime)
          or (match_type = 'mime_prefix' and match_value = split_part(p_mime, '/', 1))
       order by case match_type
                  when 'extension'   then 1
                  when 'mime'        then 2
                  when 'mime_prefix' then 3
                end
       limit 1;
    $$
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`drop function if exists public.resolve_file_icon(text, citext)`.execute(db)
  await sql`drop function if exists public.can_write_folder(uuid)`.execute(db)
  await sql`drop function if exists public.can_read_folder(uuid)`.execute(db)
  await sql`drop function if exists public.folder_permission(uuid)`.execute(db)
  await sql`drop function if exists public.is_admin()`.execute(db)
}
