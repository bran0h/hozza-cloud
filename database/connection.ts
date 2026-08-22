import { Kysely, PostgresDialect, type Kysely as KyselyType } from 'kysely'
import pg from 'pg'

/**
 * Migrations talk straight to Postgres, not through supabase-js.
 *
 * DATABASE_URL must be the *direct* connection or the session pooler. The
 * transaction pooler (port 6543) does not hold session state, so the advisory
 * lock the runner takes would be released immediately and concurrent deploys
 * could interleave DDL.
 */
export function createDb(): KyselyType<any> {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. Copy .env.example to .env and fill in the Supabase direct connection string.',
    )
  }

  if (connectionString.includes(':6543')) {
    throw new Error(
      'DATABASE_URL points at the transaction pooler (:6543). Migrations need the direct connection or session pooler (:5432).',
    )
  }

  return new Kysely<any>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({
        connectionString,
        max: 1,
        ssl: connectionString.includes('localhost') ? false : { rejectUnauthorized: false },
      }),
    }),
  })
}
