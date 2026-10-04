import { type Kysely, sql } from 'kysely'

export const ADMIN_EMAILS = ['hozzova.lucka@gmail.com', 'brankohozza@gmail.com']

/**
 * Idempotent, so this runs on every deploy. The list only decides who becomes an
 * admin when their account is *created*. After that, roles belong to auth.hozza.dev:
 * promoting from here on every deploy would quietly undo an admin removed there.
 */
export async function run(db: Kysely<any>): Promise<void> {
  for (const email of ADMIN_EMAILS) {
    await sql`
      insert into public.admin_emails (email) values (${email})
      on conflict (email) do nothing
    `.execute(db)
  }
}
