import { type Kysely, sql } from 'kysely'

export const ADMIN_EMAILS = [
  'hozzova.lucka@gmail.com',
  'brankohozza@gmail.com',
]

/**
 * Idempotent, so this runs on every deploy and the admin list in the repo stays
 * the source of truth. The second statement covers the case where someone was
 * added to the list *after* they had already signed up.
 */
export async function run(db: Kysely<any>): Promise<void> {
  for (const email of ADMIN_EMAILS) {
    await sql`
      insert into public.admin_emails (email) values (${email})
      on conflict (email) do nothing
    `.execute(db)
  }

  await sql`
    update public.profiles p
       set role = 'admin'
      from public.admin_emails a
     where a.email = p.email and p.role <> 'admin'
  `.execute(db)
}
