import { type Kysely, sql } from 'kysely'

/**
 * Defaults point at static paths under /icons/filetypes/, not R2 — the common
 * case should not cost a presign round-trip. Admin overrides replace icon_key
 * with an R2 key later.
 */
const ICONS: Array<
  [matchType: 'extension' | 'mime' | 'mime_prefix', value: string, icon: string, label: string]
> = [
  ['mime_prefix', 'image', 'image', 'Images'],
  ['mime_prefix', 'video', 'video', 'Video'],
  ['mime_prefix', 'audio', 'audio', 'Audio'],
  ['mime_prefix', 'text', 'text', 'Text'],
  ['mime_prefix', 'font', 'font', 'Fonts'],

  ['mime', 'application/pdf', 'pdf', 'PDF'],
  ['mime', 'application/zip', 'archive', 'ZIP archive'],
  ['mime', 'application/x-tar', 'archive', 'TAR archive'],
  ['mime', 'application/gzip', 'archive', 'GZip archive'],
  ['mime', 'application/x-7z-compressed', 'archive', '7-Zip archive'],
  ['mime', 'application/vnd.rar', 'archive', 'RAR archive'],

  ['extension', 'doc', 'doc', 'Word document'],
  ['extension', 'docx', 'doc', 'Word document'],
  ['extension', 'odt', 'doc', 'OpenDocument text'],
  ['extension', 'xls', 'sheet', 'Excel spreadsheet'],
  ['extension', 'xlsx', 'sheet', 'Excel spreadsheet'],
  ['extension', 'ods', 'sheet', 'OpenDocument sheet'],
  ['extension', 'csv', 'sheet', 'CSV'],
  ['extension', 'ppt', 'slides', 'PowerPoint'],
  ['extension', 'pptx', 'slides', 'PowerPoint'],
  ['extension', 'odp', 'slides', 'OpenDocument slides'],

  ['extension', 'js', 'code', 'JavaScript'],
  ['extension', 'ts', 'code', 'TypeScript'],
  ['extension', 'json', 'code', 'JSON'],
  ['extension', 'html', 'code', 'HTML'],
  ['extension', 'css', 'code', 'CSS'],
  ['extension', 'py', 'code', 'Python'],
  ['extension', 'sh', 'code', 'Shell script'],
  ['extension', 'sql', 'code', 'SQL'],
]

export async function run(db: Kysely<any>): Promise<void> {
  for (const [matchType, value, icon, label] of ICONS) {
    await sql`
      insert into public.file_type_icons (match_type, match_value, icon_key, label)
      values (${matchType}::icon_match_type, ${value}, ${`/icons/filetypes/${icon}.svg`}, ${label})
      on conflict (match_type, match_value) do nothing
    `.execute(db)
  }
}
