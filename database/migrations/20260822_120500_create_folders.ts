import { type Kysely, sql } from 'kysely'

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('folders')
    .addColumn('id', 'uuid', (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('parent_id', 'uuid', (c) => c.references('folders.id').onDelete('cascade'))
    .addColumn('owner_id', 'uuid', (c) => c.notNull().references('profiles.id').onDelete('cascade'))
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('ancestor_ids', sql`uuid[]`, (c) => c.notNull().defaultTo(sql`'{}'::uuid[]`))
    .addColumn('depth', 'integer', (c) => c.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn('deleted_at', 'timestamptz')
    .addCheckConstraint('folders_name_not_blank', sql`length(btrim(name)) > 0`)
    .execute()

  await sql`
    create unique index folders_unique_name
      on public.folders (parent_id, lower(name)) where deleted_at is null;

    create unique index folders_one_root
      on public.folders (owner_id) where parent_id is null and deleted_at is null;

    create index folders_parent_idx     on public.folders (parent_id) where deleted_at is null;
    create index folders_owner_idx      on public.folders (owner_id)  where deleted_at is null;
    create index folders_ancestors_gin  on public.folders using gin (ancestor_ids);
  `.execute(db)

  // ancestor_ids is a materialised ancestor chain. RLS has to answer "does a
  // share on this folder or any parent apply to me?" on every row; a recursive
  // CTE inside a policy predicate would make listings unusably slow, an indexed
  // array containment check does not.
  await sql`
    create or replace function public.folders_set_ancestors()
    returns trigger language plpgsql as $$
    begin
      if new.parent_id is null then
        new.ancestor_ids := '{}'::uuid[];
        new.depth := 0;
      else
        select p.ancestor_ids || p.id, p.depth + 1
          into new.ancestor_ids, new.depth
          from public.folders p
         where p.id = new.parent_id;

        if new.ancestor_ids is null then
          raise exception 'parent folder % not found', new.parent_id;
        end if;

        if new.id = any (new.ancestor_ids) then
          raise exception 'cannot move a folder into its own descendant';
        end if;
      end if;
      return new;
    end $$
  `.execute(db)

  await sql`
    create trigger folders_ancestors_biu
      before insert or update of parent_id on public.folders
      for each row execute function public.folders_set_ancestors()
  `.execute(db)

  // Moving a folder has to rewrite the whole subtree, not just the moved row.
  await sql`
    create or replace function public.folders_reparent_subtree()
    returns trigger language plpgsql as $$
    begin
      with recursive sub as (
        select id, ancestor_ids, depth
          from public.folders where id = new.id
        union all
        select f.id, s.ancestor_ids || s.id, s.depth + 1
          from public.folders f
          join sub s on f.parent_id = s.id
      )
      update public.folders f
         set ancestor_ids = sub.ancestor_ids,
             depth        = sub.depth
        from sub
       where f.id = sub.id and f.id <> new.id;
      return null;
    end $$
  `.execute(db)

  await sql`
    create trigger folders_reparent_aiu
      after update of parent_id on public.folders
      for each row when (old.parent_id is distinct from new.parent_id)
      execute function public.folders_reparent_subtree()
  `.execute(db)

  await sql`
    create trigger folders_touch_updated_at
      before update on public.folders
      for each row execute function public.touch_updated_at()
  `.execute(db)

  await sql`alter table public.folders enable row level security`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('folders').execute()
  await sql`drop function if exists public.folders_reparent_subtree()`.execute(db)
  await sql`drop function if exists public.folders_set_ancestors()`.execute(db)
}
