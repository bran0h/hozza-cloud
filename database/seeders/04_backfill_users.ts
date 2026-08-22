import { type Kysely, sql } from 'kysely'

/**
 * Backfills accounts that predate `handle_new_user`.
 *
 * The trigger only fires for users created after it existed, so anyone who
 * signed up during initial setup has no profile and no root folder. Idempotent,
 * so it is safe on every deploy and doubles as a repair for any future gap.
 */
export async function run(db: Kysely<any>): Promise<void> {
  await sql`
    insert into public.profiles (id, email, full_name, avatar_url, role)
    select
      u.id,
      u.email,
      coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name'),
      coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture'),
      case when exists (select 1 from public.admin_emails a where a.email = u.email)
           then 'admin'::user_role else 'user'::user_role end
      from auth.users u
     where u.email is not null
       and not exists (select 1 from public.profiles p where p.id = u.id)
    on conflict (id) do nothing
  `.execute(db)

  // Admins only — non-admins have no personal drive, they work inside shares.
  await sql`
    insert into public.folders (owner_id, name, parent_id)
    select p.id, 'My Drive', null
      from public.profiles p
     where p.role = 'admin'
       and not exists (
         select 1 from public.folders f
          where f.owner_id = p.id and f.parent_id is null and f.deleted_at is null
       )
  `.execute(db)
}
