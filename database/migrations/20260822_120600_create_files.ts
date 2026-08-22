import { type Kysely, sql } from 'kysely'

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('files')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('folder_id', 'uuid', (c) => c.notNull().references('folders.id').onDelete('cascade'))
    .addColumn('owner_id', 'uuid', (c) => c.notNull().references('profiles.id').onDelete('cascade'))
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('extension', sql`citext`)
    .addColumn('mime_type', 'text', (c) => c.notNull())
    .addColumn('size_bytes', 'bigint', (c) => c.notNull())
    .addColumn('checksum', 'text')
    .addColumn('status', sql`file_status`, (c) =>
      c.notNull().defaultTo(sql`'pending'::file_status`),
    )
    .addColumn('width', 'integer')
    .addColumn('height', 'integer')
    .addColumn('duration_seconds', sql`numeric(10,3)`)
    .addColumn('preview_status', sql`preview_status`, (c) =>
      c.notNull().defaultTo(sql`'none'::preview_status`),
    )
    .addColumn('preview_updated_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('deleted_at', 'timestamptz')
    .addCheckConstraint('files_name_not_blank', sql`length(btrim(name)) > 0`)
    .addCheckConstraint('files_size_non_negative', sql`size_bytes >= 0`)
    .execute()

  // R2 keys are derived from the id (files/{id}/original), never stored. A
  // rename or move is then pure metadata and the key can never drift.
  await sql`
    create unique index files_unique_name
      on public.files (folder_id, lower(name)) where deleted_at is null;

    create index files_folder_idx  on public.files (folder_id) where deleted_at is null;
    create index files_owner_idx   on public.files (owner_id)  where deleted_at is null;
    create index files_pending_idx on public.files (created_at) where status = 'pending';
    create index files_preview_queue_idx
      on public.files (created_at) where preview_status = 'pending';
    create index files_trash_idx on public.files (deleted_at) where deleted_at is not null;
  `.execute(db)

  await sql`
    create trigger files_touch_updated_at
      before update on public.files
      for each row execute function public.touch_updated_at()
  `.execute(db)

  // Quota accounting. Only 'ready' bytes count, so an abandoned upload that
  // never completes cannot eat someone's allowance.
  await sql`
    create or replace function public.files_sync_used_bytes()
    returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
    declare
      old_counted boolean := false;
      new_counted boolean := false;
    begin
      if tg_op in ('UPDATE', 'DELETE') then
        old_counted := old.status = 'ready' and old.deleted_at is null;
      end if;
      if tg_op in ('INSERT', 'UPDATE') then
        new_counted := new.status = 'ready' and new.deleted_at is null;
      end if;

      if old_counted and not new_counted then
        update public.profiles set used_bytes = greatest(0, used_bytes - old.size_bytes)
         where id = old.owner_id;
      elsif new_counted and not old_counted then
        update public.profiles set used_bytes = used_bytes + new.size_bytes
         where id = new.owner_id;
      elsif old_counted and new_counted and old.size_bytes <> new.size_bytes then
        update public.profiles
           set used_bytes = greatest(0, used_bytes - old.size_bytes + new.size_bytes)
         where id = new.owner_id;
      end if;

      return null;
    end $$
  `.execute(db)

  await sql`
    create trigger files_used_bytes_aiud
      after insert or update or delete on public.files
      for each row execute function public.files_sync_used_bytes()
  `.execute(db)

  await sql`alter table public.files enable row level security`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('files').execute()
  await sql`drop function if exists public.files_sync_used_bytes()`.execute(db)
}
