import { type Kysely, sql } from 'kysely'

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('folder_shares')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('folder_id', 'uuid', (c) => c.notNull().references('folders.id').onDelete('cascade'))
    .addColumn('created_by', 'uuid', (c) =>
      c.notNull().references('profiles.id').onDelete('cascade'),
    )
    .addColumn('audience', sql`share_audience`, (c) => c.notNull())
    .addColumn('email', sql`citext`)
    .addColumn('token', 'text', (c) => c.unique())
    .addColumn('password_hash', 'text')
    .addColumn('permission', sql`share_permission`, (c) =>
      c.notNull().defaultTo(sql`'read'::share_permission`),
    )
    .addColumn('expires_at', 'timestamptz')
    .addColumn('revoked_at', 'timestamptz')
    .addColumn('last_accessed_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'folder_shares_audience_shape',
      sql`
      (audience = 'email'  and email is not null and token is null)
      or
      (audience = 'public' and token is not null and email is null)
    `,
    )
    .execute()

  await sql`
    create unique index folder_shares_unique_email
      on public.folder_shares (folder_id, email)
      where audience = 'email' and revoked_at is null;

    create index folder_shares_folder_idx on public.folder_shares (folder_id)
      where revoked_at is null;

    create index folder_shares_email_idx on public.folder_shares (email)
      where audience = 'email' and revoked_at is null;
  `.execute(db)

  await sql`alter table public.folder_shares enable row level security`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('folder_shares').execute()
}
