import { type Kysely, sql } from 'kysely'

/**
 * Only admins get a drive of their own.
 *
 * `handle_new_user` previously gave every account a "My Drive" root, so any
 * Google account that signed in could create folders and upload files into
 * personal storage. Non-admins now work entirely inside folders shared with
 * them; a root folder for them is dead weight that also reads as ownership.
 *
 * Existing personal roots are deliberately left alone — one non-admin already
 * has files there, and silently deleting someone's data is not a migration's
 * job. `requireFolderWrite` blocks writes to them regardless, and
 * `pnpm db:doctor` reports them.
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
        email      = excluded.email,
        full_name  = coalesce(excluded.full_name, public.profiles.full_name),
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

      -- Admins only. Everyone else has no personal drive at all.
      if v_role = 'admin' then
        insert into public.folders (owner_id, name, parent_id)
        select new.id, 'My Drive', null
         where not exists (
           select 1 from public.folders
            where owner_id = new.id and parent_id is null and deleted_at is null
         );
      end if;

      return new;
    end $$
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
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
        email      = excluded.email,
        full_name  = coalesce(excluded.full_name, public.profiles.full_name),
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

      insert into public.folders (owner_id, name, parent_id)
      select new.id, 'My Drive', null
       where not exists (
         select 1 from public.folders
          where owner_id = new.id and parent_id is null and deleted_at is null
       );

      return new;
    end $$
  `.execute(db)
}
