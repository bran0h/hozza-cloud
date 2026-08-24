import { type Kysely, sql } from 'kysely'

/**
 * "Taken, or failing that uploaded" as a real column.
 *
 * The timeline has to interleave photographs that carry an EXIF date with ones
 * that do not — a 2019 holiday belongs in 2019 whenever it was uploaded, and
 * yesterday's screenshot belongs at the top.
 *
 * Ordering by `taken_at` then `created_at` does *not* do that: it puts every
 * dated row above every undated one, whatever their dates. The suite caught it.
 * A single expression is what the sort needs, and PostgREST cannot order by an
 * expression — so the expression becomes a stored column, which also gives the
 * cursor one value to compare instead of two conditions.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    alter table public.files
      add column if not exists timeline_at timestamptz
      generated always as (coalesce(taken_at, created_at)) stored;

    -- Replaces the expression index from the previous migration, which a plain
    -- column ordering cannot use.
    drop index if exists public.files_timeline_idx;

    create index if not exists files_timeline_idx
      on public.files (owner_id, timeline_at desc)
      where deleted_at is null;
  `.execute(db)

  // Read-only by definition: Postgres maintains it, so no write grant.
  await sql`grant select (timeline_at) on public.files to authenticated`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    drop index if exists public.files_timeline_idx;

    alter table public.files drop column if exists timeline_at;

    create index if not exists files_timeline_idx
      on public.files (owner_id, (coalesce(taken_at, created_at)) desc)
      where deleted_at is null;
  `.execute(db)
}
