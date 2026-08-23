import { type Kysely, sql } from 'kysely'

/**
 * Lets an anonymous visitor delete what they themselves added through an upload
 * link — and nothing else.
 *
 * Uploads through a public link are attributed to the link's creator, because
 * `files.owner_id` is NOT NULL and a visitor has no profile. That makes
 * `owner_id` useless for answering "did *you* put this here?", so it is
 * recorded separately.
 *
 * What is stored is a SHA-256 of the visitor's cookie value, never the value
 * itself: the cookie is what authorises the delete, so a leaked database should
 * not hand anyone the ability to impersonate a visitor.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    alter table public.files
      add column if not exists visitor_hash text,
      add column if not exists share_id uuid;

    alter table public.folders
      add column if not exists visitor_hash text,
      add column if not exists share_id uuid;

    comment on column public.folders.share_id is
      'Which link this was created through. Deliberately NOT a foreign key: a '
      'second FK between folders and folder_shares makes PostgREST embeds '
      'ambiguous, and folders!inner(...) in sharedWithMe silently returns '
      'nothing rather than erroring. Provenance only, never joined on.';

    -- Every lookup is "this visitor's rows inside this folder", never a scan.
    create index if not exists files_visitor_idx   on public.files   (visitor_hash) where visitor_hash is not null;
    create index if not exists folders_visitor_idx on public.folders (visitor_hash) where visitor_hash is not null;
  `.execute(db)

  /*
   * Not exposed through RLS at all. Anonymous deletes go through
   * /api/share/:token/**, which runs as the service role and checks the cookie
   * itself — there is no anon JWT for a policy to read a visitor id from.
   */
  await sql`
    revoke select (visitor_hash) on public.files   from authenticated;
    revoke select (visitor_hash) on public.folders from authenticated;
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    drop index if exists public.files_visitor_idx;
    drop index if exists public.folders_visitor_idx;

    alter table public.files
      drop column if exists visitor_hash,
      drop column if exists share_id;

    alter table public.folders
      drop column if exists visitor_hash,
      drop column if exists share_id;
  `.execute(db)
}
