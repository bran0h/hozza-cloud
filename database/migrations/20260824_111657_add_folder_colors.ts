import { type Kysely, sql } from 'kysely'

/**
 * An optional accent colour per folder.
 *
 * Stored as a palette key, not a hex value: a colour chosen in light mode is
 * unreadable in dark mode as often as not, and the set can be retuned later
 * without rewriting every row. The check constraint keeps a typo or a stray
 * `#ff0000` out of the column entirely, rather than trusting every write path
 * to validate.
 *
 * Null means "no accent", which is the default and stays the common case.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    alter table public.folders
      add column if not exists color text;

    alter table public.folders
      add constraint folders_color_palette check (
        color is null or color in ('red', 'amber', 'green', 'teal', 'blue', 'violet', 'pink', 'slate')
      );
  `.execute(db)

  /*
   * Column-level grant, matching how the other client-writable columns are
   * handled (§5.6): the folder owner may recolour, and RLS decides who that is.
   */
  await sql`grant update (color) on public.folders to authenticated`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    alter table public.folders
      drop constraint if exists folders_color_palette,
      drop column if exists color;
  `.execute(db)
}
