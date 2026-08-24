import { type Kysely, sql } from 'kysely'

/**
 * When a photo was taken, as distinct from when it was uploaded.
 *
 * A folder tree is the wrong shape for photographs, and a timeline needs the
 * date the picture was made. Grouping by `created_at` instead would collapse a
 * whole imported library into the month it was imported — which is precisely
 * the case the timeline exists for.
 *
 * Null for anything without a usable date: the timeline falls back to
 * `created_at` for display, so nothing disappears.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    alter table public.files
      add column if not exists taken_at timestamptz;

    /*
     * The timeline orders by "taken, or failing that uploaded", so the index has
     * to be on that expression — an index on taken_at alone cannot serve it.
     */
    create index if not exists files_timeline_idx
      on public.files (owner_id, (coalesce(taken_at, created_at)) desc)
      where deleted_at is null;
  `.execute(db)

  // Written by the upload handshake, like width and height, so the client may
  // set it on its own row.
  await sql`grant update (taken_at) on public.files to authenticated`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    drop index if exists public.files_timeline_idx;
    alter table public.files drop column if exists taken_at;
  `.execute(db)
}
