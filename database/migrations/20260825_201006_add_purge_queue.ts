import { type Kysely, sql } from 'kysely'

/**
 * "Delete this for good" as a durable request, rather than as work a request
 * has to finish before it returns.
 *
 * Emptying a full trash meant several hundred sequential R2 deletes inside one
 * invocation, which ran past the 60-second wall and answered with a timeout —
 * after deleting an unknown amount. Batching from the browser made each call
 * short but moved the problem rather than solving it: the loop lived in a page,
 * so navigating away, closing the tab or turning the machine off abandoned the
 * rest.
 *
 * So the intent is written down instead. Stamping a row is one fast statement
 * that cannot time out, the rows leave the trash view the moment it is stamped,
 * and the actual deleting is drained in bounded batches by whoever gets there
 * first — the nightly task, or the page while someone is still watching. The
 * work survives the browser because it was never the browser's to hold.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    alter table public.files
      add column if not exists purge_requested_at timestamptz;

    alter table public.folders
      add column if not exists purge_requested_at timestamptz;

    -- Partial, because the queue is empty almost all of the time: the index
    -- holds the handful of rows waiting rather than a copy of every row.
    create index if not exists files_purge_queue_idx
      on public.files (purge_requested_at)
      where purge_requested_at is not null;

    create index if not exists folders_purge_queue_idx
      on public.folders (purge_requested_at)
      where purge_requested_at is not null;
  `.execute(db)

  /*
   * Readable, so the trash can hide what is already on its way out, but not
   * writable: scheduling a permanent delete goes through the endpoint, which
   * checks ownership. A client that could stamp the column directly could queue
   * anything RLS lets it see for destruction.
   */
  await sql`
    grant select (purge_requested_at) on public.files   to authenticated;
    grant select (purge_requested_at) on public.folders to authenticated;
  `.execute(db)

  /*
   * How many bytes are queued but not yet deleted.
   *
   * `used_bytes` is maintained by a trigger on row delete, so it does not move
   * until the drain actually runs. Reported as-is, that turns a deferred delete
   * into something the person can see: they empty the trash, are told it is
   * gone, and their storage bar does not budge — worse, they still cannot upload
   * into the space they just cleared. Subtracting this makes the deferral
   * invisible, which is the only honest way to defer it.
   *
   * A function rather than a client-side sum: PostgREST cannot aggregate, and
   * the alternative was fetching every queued row to add up in JavaScript.
   */
  await sql`
    create or replace function public.pending_purge_bytes(p_owner uuid)
    returns bigint
    language sql stable security definer set search_path = public, pg_temp as $$
      select coalesce(sum(size_bytes), 0)::bigint
      from public.files
      where owner_id = p_owner
        and purge_requested_at is not null;
    $$
  `.execute(db)

  /*
   * Service role only, deliberately.
   *
   * Default EXECUTE for new functions is revoked project-wide (121800), and this
   * one takes an owner id with no `auth.uid()` check inside it — granted to
   * `authenticated` it would let anyone ask about anyone. Every caller is
   * server-side and already knows whose profile it is reading.
   */
  await sql`
    grant execute on function public.pending_purge_bytes(uuid) to service_role;
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`drop function if exists public.pending_purge_bytes(uuid)`.execute(db)

  await sql`
    drop index if exists public.files_purge_queue_idx;
    drop index if exists public.folders_purge_queue_idx;

    alter table public.files   drop column if exists purge_requested_at;
    alter table public.folders drop column if exists purge_requested_at;
  `.execute(db)
}
