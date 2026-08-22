import { type Kysely, sql } from 'kysely'

export async function up(db: Kysely<any>): Promise<void> {
  await sql`create extension if not exists pgcrypto`.execute(db)
  await sql`create extension if not exists citext`.execute(db)
}

export async function down(_db: Kysely<any>): Promise<void> {
  // Extensions are shared infrastructure; dropping them could break other
  // objects that outlive this migration. Intentionally a no-op.
}
