import { type Kysely, sql } from 'kysely'

/**
 * Lets a single file be shared, not only a folder.
 *
 * "Send me that one PDF" previously meant making a folder for it. This extends
 * the existing table rather than adding a second one: a share is a share, and
 * two tables would mean two token spaces, two password implementations and two
 * expiry paths — with only one of them getting the next bug fix.
 *
 * The table keeps its name. `folder_shares` is now a slight misnomer, which is
 * cheaper than renaming a table five policies and a permission function depend
 * on.
 *
 * **A file share must not grant folder access.** `folder_permission()` matches
 * on `s.folder_id = any(chain)`, so a row with a null `folder_id` can never
 * satisfy it — the isolation is structural rather than a rule to remember.
 *
 * Public links only, for now: an email share would have to make the file
 * readable through RLS, which means new policy paths on `files`. A link needs
 * none of that, because it is resolved server-side with the service role.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    alter table public.folder_shares
      alter column folder_id drop not null,
      add column if not exists file_id uuid references public.files(id) on delete cascade;

    -- Exactly one target. Neither would be a share of nothing; both would make
    -- every read path ambiguous about what it is scoped to.
    alter table public.folder_shares
      add constraint folder_shares_one_target check (
        (folder_id is not null and file_id is null)
        or (folder_id is null and file_id is not null)
      );

    create index if not exists folder_shares_file_idx
      on public.folder_shares (file_id) where revoked_at is null;
  `.execute(db)

  /*
   * A file share is managed by whoever owns the folder the file sits in, which
   * is the same person who could share the folder itself.
   *
   * The policies were written when `folder_id` was NOT NULL and read
   * `folder_permission(folder_id) = 'owner'` — which is null, and therefore
   * false, for a file share. Left alone, an owner could not see or revoke their
   * own file shares through RLS.
   */
  await sql`
    create or replace function public.can_manage_share(p_folder_id uuid, p_file_id uuid)
    returns boolean
    language sql stable security definer set search_path = public, pg_temp as $$
      select case
        when p_folder_id is not null then public.folder_permission(p_folder_id) = 'owner'
        when p_file_id is not null then exists (
          select 1 from public.files f
           where f.id = p_file_id
             and public.folder_permission(f.folder_id) = 'owner'
        )
        else false
      end;
    $$;

    grant execute on function public.can_manage_share(uuid, uuid) to authenticated;
  `.execute(db)

  await sql`
    drop policy if exists folder_shares_select on public.folder_shares;
    drop policy if exists folder_shares_insert on public.folder_shares;
    drop policy if exists folder_shares_update on public.folder_shares;
    drop policy if exists folder_shares_delete on public.folder_shares;

    create policy folder_shares_select on public.folder_shares
      for select to authenticated
      using (public.can_manage_share(folder_id, file_id));

    create policy folder_shares_insert on public.folder_shares
      for insert to authenticated
      with check (
        public.can_manage_share(folder_id, file_id)
        and created_by = (select auth.uid())
      );

    create policy folder_shares_update on public.folder_shares
      for update to authenticated
      using (public.can_manage_share(folder_id, file_id))
      with check (public.can_manage_share(folder_id, file_id));

    create policy folder_shares_delete on public.folder_shares
      for delete to authenticated
      using (public.can_manage_share(folder_id, file_id));
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    drop policy if exists folder_shares_select on public.folder_shares;
    drop policy if exists folder_shares_insert on public.folder_shares;
    drop policy if exists folder_shares_update on public.folder_shares;
    drop policy if exists folder_shares_delete on public.folder_shares;

    create policy folder_shares_select on public.folder_shares
      for select to authenticated
      using (public.folder_permission(folder_id) = 'owner');

    create policy folder_shares_insert on public.folder_shares
      for insert to authenticated
      with check (
        public.folder_permission(folder_id) = 'owner'
        and created_by = (select auth.uid())
      );

    create policy folder_shares_update on public.folder_shares
      for update to authenticated
      using (public.folder_permission(folder_id) = 'owner')
      with check (public.folder_permission(folder_id) = 'owner');

    create policy folder_shares_delete on public.folder_shares
      for delete to authenticated
      using (public.folder_permission(folder_id) = 'owner');
  `.execute(db)

  await sql`drop function if exists public.can_manage_share(uuid, uuid)`.execute(db)

  await sql`
    delete from public.folder_shares where file_id is not null;

    alter table public.folder_shares
      drop constraint if exists folder_shares_one_target,
      drop column if exists file_id;

    alter table public.folder_shares alter column folder_id set not null;
  `.execute(db)
}
