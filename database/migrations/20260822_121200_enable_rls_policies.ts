import { type Kysely, sql } from 'kysely'

/**
 * Policies are split from the helper functions (121100) on purpose: policy
 * iteration is frequent during development and you want to re-run just this
 * file's down/up.
 *
 * Anonymous public-share access is deliberately absent here. RLS cannot see a
 * token in the URL, so /s/{token} is served by Nitro with the service role
 * after validating the share — one auditable trust boundary instead of a
 * token smuggled through JWT claims. See PLAN.md §5.6 and §8.1.
 */
export async function up(db: Kysely<any>): Promise<void> {
  // ── profiles ────────────────────────────────────────────────────────────
  // Privilege escalation (role / quota_bytes / used_bytes) is blocked by
  // column-level UPDATE grants in 121400, not by a trigger. A guard trigger
  // here would also fire on the quota-accounting trigger's own writes and
  // break every upload.
  await sql`
    create policy profiles_select on public.profiles
      for select to authenticated
      using (id = (select auth.uid()) or public.is_admin());

    create policy profiles_update_self on public.profiles
      for update to authenticated
      using (id = (select auth.uid()))
      with check (id = (select auth.uid()));
  `.execute(db)

  // ── folders ─────────────────────────────────────────────────────────────
  await sql`
    create policy folders_select on public.folders
      for select to authenticated
      using (deleted_at is null and public.folder_permission(id) is not null);

    create policy folders_insert on public.folders
      for insert to authenticated
      with check (
        owner_id = (select auth.uid())
        and (parent_id is null or public.can_write_folder(parent_id))
      );

    create policy folders_update on public.folders
      for update to authenticated
      using (public.folder_permission(id) = 'owner')
      with check (public.folder_permission(id) = 'owner');

    create policy folders_delete on public.folders
      for delete to authenticated
      using (public.folder_permission(id) = 'owner');
  `.execute(db)

  // ── files ───────────────────────────────────────────────────────────────
  // An 'upload' share can add files and manage its own, but never touch
  // somebody else's — that stays with the folder owner.
  await sql`
    create policy files_select on public.files
      for select to authenticated
      using (deleted_at is null and public.folder_permission(folder_id) is not null);

    create policy files_insert on public.files
      for insert to authenticated
      with check (
        owner_id = (select auth.uid())
        and public.can_write_folder(folder_id)
      );

    create policy files_update on public.files
      for update to authenticated
      using (
        public.folder_permission(folder_id) = 'owner'
        or (owner_id = (select auth.uid()) and public.can_write_folder(folder_id))
      )
      with check (
        public.folder_permission(folder_id) = 'owner'
        or (owner_id = (select auth.uid()) and public.can_write_folder(folder_id))
      );

    create policy files_delete on public.files
      for delete to authenticated
      using (
        public.folder_permission(folder_id) = 'owner'
        or (owner_id = (select auth.uid()) and public.can_write_folder(folder_id))
      );
  `.execute(db)

  // ── folder_shares ───────────────────────────────────────────────────────
  // Only the folder owner sees or manages shares. Recipients never enumerate
  // who else a folder was shared with.
  await sql`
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

  // ── file_type_icons ─────────────────────────────────────────────────────
  await sql`
    create policy file_type_icons_select on public.file_type_icons
      for select to authenticated using (true);

    create policy file_type_icons_write on public.file_type_icons
      for all to authenticated
      using (public.is_admin()) with check (public.is_admin());
  `.execute(db)

  // ── app_settings / admin_emails / audit_events ──────────────────────────
  // Admin-readable; all writes go through the service role in server routes.
  await sql`
    create policy app_settings_select on public.app_settings
      for select to authenticated using (public.is_admin());

    create policy admin_emails_select on public.admin_emails
      for select to authenticated using (public.is_admin());

    create policy audit_events_select on public.audit_events
      for select to authenticated using (public.is_admin());
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    drop policy if exists profiles_select          on public.profiles;
    drop policy if exists profiles_update_self     on public.profiles;
    drop policy if exists folders_select           on public.folders;
    drop policy if exists folders_insert           on public.folders;
    drop policy if exists folders_update           on public.folders;
    drop policy if exists folders_delete           on public.folders;
    drop policy if exists files_select             on public.files;
    drop policy if exists files_insert             on public.files;
    drop policy if exists files_update             on public.files;
    drop policy if exists files_delete             on public.files;
    drop policy if exists folder_shares_select     on public.folder_shares;
    drop policy if exists folder_shares_insert     on public.folder_shares;
    drop policy if exists folder_shares_update     on public.folder_shares;
    drop policy if exists folder_shares_delete     on public.folder_shares;
    drop policy if exists file_type_icons_select   on public.file_type_icons;
    drop policy if exists file_type_icons_write    on public.file_type_icons;
    drop policy if exists app_settings_select      on public.app_settings;
    drop policy if exists admin_emails_select      on public.admin_emails;
    drop policy if exists audit_events_select      on public.audit_events;
  `.execute(db)
}
