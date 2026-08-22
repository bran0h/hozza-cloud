import { type Kysely, sql } from 'kysely'

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('file_type_icons')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('match_type', sql`icon_match_type`, (c) => c.notNull())
    .addColumn('match_value', sql`citext`, (c) => c.notNull())
    .addColumn('icon_key', 'text', (c) => c.notNull())
    .addColumn('label', 'text')
    .addColumn('updated_by', 'uuid', (c) => c.references('profiles.id').onDelete('set null'))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('file_type_icons_unique_match', ['match_type', 'match_value'])
    .execute()

  await sql`
    create trigger file_type_icons_touch_updated_at
      before update on public.file_type_icons
      for each row execute function public.touch_updated_at()
  `.execute(db)

  await sql`alter table public.file_type_icons enable row level security`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('file_type_icons').execute()
}
