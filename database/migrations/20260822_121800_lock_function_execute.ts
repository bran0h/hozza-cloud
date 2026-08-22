import { type Kysely, sql } from 'kysely'

/**
 * Closes a gap left by 121400.
 *
 * That migration revoked EXECUTE on *existing* functions, but Postgres grants
 * EXECUTE to PUBLIC on every newly created function, and 121400 only altered
 * default privileges for tables. So `folder_child_sizes`, `folder_size` and
 * `share_child_sizes` (121600–121700) each came back with PUBLIC and, via
 * Supabase's defaults, `anon` able to execute them.
 *
 * Not currently exploitable — each gates on `can_read_folder()`, which needs
 * `auth.uid()`, so an anonymous caller gets nothing back. But "safe because of
 * a check inside the function" is a worse guarantee than "cannot be called",
 * and the next function added would inherit the same gap.
 *
 * RLS policies call these as the *invoking* role, so `authenticated` must keep
 * EXECUTE on the helpers — revoke that and every folder query fails.
 */
const AUTHENTICATED_NEEDS = [
  'public.is_admin()',
  'public.folder_permission(uuid)',
  'public.can_read_folder(uuid)',
  'public.can_write_folder(uuid)',
  'public.resolve_file_icon(text, citext)',
  'public.folder_child_sizes(uuid)',
  'public.folder_size(uuid)',
]

export async function up(db: Kysely<any>): Promise<void> {
  await sql`revoke all on all functions in schema public from public, anon, authenticated`.execute(
    db,
  )

  for (const fn of AUTHENTICATED_NEEDS) {
    await sql.raw(`grant execute on function ${fn} to authenticated`).execute(db)
  }

  // share_child_sizes has no gate of its own and stays service-role only.
  await sql`grant execute on function public.share_child_sizes(uuid) to service_role`.execute(db)

  // Future functions must not inherit PUBLIC EXECUTE either.
  await sql`
    alter default privileges in schema public
      revoke execute on functions from public, anon, authenticated;
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    alter default privileges in schema public
      grant execute on functions to public;
    grant execute on all functions in schema public to anon, authenticated;
  `.execute(db)
}
