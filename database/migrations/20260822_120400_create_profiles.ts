import { type Kysely, sql } from 'kysely'

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('profiles')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('email', sql`citext`, (c) => c.notNull().unique())
    .addColumn('full_name', 'text')
    .addColumn('avatar_url', 'text')
    .addColumn('role', sql`user_role`, (c) => c.notNull().defaultTo(sql`'user'::user_role`))
    .addColumn('quota_bytes', 'bigint', (c) => c.notNull().defaultTo(sql`21474836480`)) // 20 GiB
    .addColumn('used_bytes', 'bigint', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .execute()

  // FK to auth.users is added separately: it is the one dependency on Supabase's
  // own schema, and keeping it isolated makes the table testable elsewhere.
  await sql`
    alter table public.profiles
      add constraint profiles_id_fkey
      foreign key (id) references auth.users (id) on delete cascade
  `.execute(db)

  await sql`
    create trigger profiles_touch_updated_at
      before update on public.profiles
      for each row execute function public.touch_updated_at()
  `.execute(db)

  await sql`alter table public.profiles enable row level security`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('profiles').execute()
}
