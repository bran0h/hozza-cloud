import { type Kysely, sql } from 'kysely'

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('audit_events')
    .addColumn('id', 'bigserial', (c) => c.primaryKey())
    .addColumn('actor_id', 'uuid', (c) => c.references('profiles.id').onDelete('set null'))
    .addColumn('actor_email', sql`citext`)
    .addColumn('action', 'text', (c) => c.notNull())
    .addColumn('subject_type', 'text')
    .addColumn('subject_id', 'text')
    .addColumn('metadata', 'jsonb', (c) => c.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('ip', sql`inet`)
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .execute()

  await sql`
    create index audit_events_created_idx on public.audit_events (created_at desc);
    create index audit_events_actor_idx   on public.audit_events (actor_id, created_at desc);
    create index audit_events_subject_idx on public.audit_events (subject_type, subject_id);
  `.execute(db)

  await sql`alter table public.audit_events enable row level security`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('audit_events').execute()
}
