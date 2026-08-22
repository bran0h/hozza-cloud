import { type Kysely, sql } from 'kysely'

/**
 * Bridges Supabase's auth.users into our profiles table on first sign-in, and
 * assigns admin from the seeded allowlist. Doing it here rather than in app
 * code means the two seeded admins are admins the moment they first log in,
 * with no manual promotion step.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    create or replace function public.handle_new_user()
    returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
    declare
      v_role user_role := 'user';
    begin
      if exists (select 1 from public.admin_emails a where a.email = new.email) then
        v_role := 'admin';
      end if;

      insert into public.profiles (id, email, full_name, avatar_url, role)
      values (
        new.id,
        new.email,
        coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
        new.raw_user_meta_data ->> 'avatar_url',
        v_role
      )
      on conflict (id) do update set
        email     = excluded.email,
        full_name = coalesce(excluded.full_name, public.profiles.full_name),
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

      -- every user gets exactly one root folder (enforced by folders_one_root)
      insert into public.folders (owner_id, name, parent_id)
      select new.id, 'My Drive', null
       where not exists (
         select 1 from public.folders
          where owner_id = new.id and parent_id is null and deleted_at is null
       );

      return new;
    end $$
  `.execute(db)

  await sql`
    drop trigger if exists on_auth_user_created on auth.users;
    create trigger on_auth_user_created
      after insert on auth.users
      for each row execute function public.handle_new_user();
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`drop trigger if exists on_auth_user_created on auth.users`.execute(db)
  await sql`drop function if exists public.handle_new_user()`.execute(db)
}
