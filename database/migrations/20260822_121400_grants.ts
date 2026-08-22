import { type Kysely, sql } from 'kysely'

/**
 * Explicit privileges. Supabase ships default-privileges that grant broadly to
 * `anon` and `authenticated`; relying on those makes our security posture a
 * property of project settings rather than of this repo. So: revoke everything,
 * then grant back precisely.
 *
 * `anon` gets nothing at all. Anonymous public-share access is served by Nitro
 * with the service role after validating the token (PLAN.md §8.1), so the
 * anonymous Postgres role has no reason to reach any table.
 *
 * Column-level UPDATE grants are what stop privilege escalation. RLS decides
 * *which rows* you may touch; it cannot express "you may edit this row but not
 * its role column". Without these, a user could `update profiles set role =
 * 'admin' where id = auth.uid()` and pass every policy.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    revoke all on all tables    in schema public from anon, authenticated;
    revoke all on all sequences in schema public from anon, authenticated;
    revoke all on all functions in schema public from anon, authenticated;
  `.execute(db)

  await sql`grant usage on schema public to authenticated`.execute(db)

  // profiles: read your own (RLS), edit only your display fields.
  // role / quota_bytes / used_bytes / email / id are deliberately absent.
  await sql`
    grant select on public.profiles to authenticated;
    grant update (full_name, avatar_url) on public.profiles to authenticated;
  `.execute(db)

  // folders: full lifecycle, constrained by RLS to what you own or can write.
  await sql`
    grant select, insert, delete on public.folders to authenticated;
    grant update (name, parent_id, deleted_at) on public.folders to authenticated;
  `.execute(db)

  // files: size_bytes / status / preview_status / owner_id are server-owned —
  // they are set during the presign + complete handshake, which verifies the
  // object actually landed in R2. Letting a client write them would let it
  // claim a file is 'ready' that was never uploaded.
  await sql`
    grant select, insert, delete on public.files to authenticated;
    grant update (name, folder_id, deleted_at) on public.files to authenticated;
  `.execute(db)

  await sql`
    grant select, insert, delete on public.folder_shares to authenticated;
    grant update (permission, expires_at, revoked_at, password_hash)
      on public.folder_shares to authenticated;
  `.execute(db)

  // Admin-gated by RLS; grants just make the policies reachable.
  await sql`
    grant select, insert, update, delete on public.file_type_icons to authenticated;
  `.execute(db)

  // Read-only surfaces. All writes go through the service role in server routes.
  await sql`
    grant select on public.app_settings  to authenticated;
    grant select on public.admin_emails  to authenticated;
    grant select on public.audit_events  to authenticated;
  `.execute(db)

  // RLS policies call these, so authenticated must be able to execute them.
  await sql`
    grant execute on function public.is_admin()                    to authenticated;
    grant execute on function public.folder_permission(uuid)       to authenticated;
    grant execute on function public.can_read_folder(uuid)         to authenticated;
    grant execute on function public.can_write_folder(uuid)        to authenticated;
    grant execute on function public.resolve_file_icon(text, citext) to authenticated;
  `.execute(db)

  // Future tables must not silently inherit broad access.
  await sql`
    alter default privileges in schema public
      revoke all on tables from anon, authenticated;
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    alter default privileges in schema public
      grant all on tables to anon, authenticated;
    grant all on all tables    in schema public to anon, authenticated;
    grant all on all sequences in schema public to anon, authenticated;
  `.execute(db)
}
