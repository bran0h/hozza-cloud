import type { Kysely } from 'kysely'

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema.createType('user_role').asEnum(['user', 'admin']).execute()
  await db.schema.createType('share_audience').asEnum(['public', 'email']).execute()
  await db.schema.createType('share_permission').asEnum(['read', 'upload']).execute()
  await db.schema.createType('file_status').asEnum(['pending', 'ready', 'failed']).execute()
  await db.schema
    .createType('preview_status')
    .asEnum(['none', 'pending', 'ready', 'unsupported', 'failed'])
    .execute()
  await db.schema
    .createType('icon_match_type')
    .asEnum(['extension', 'mime', 'mime_prefix'])
    .execute()
}

export async function down(db: Kysely<any>): Promise<void> {
  for (const t of [
    'icon_match_type',
    'preview_status',
    'file_status',
    'share_permission',
    'share_audience',
    'user_role',
  ]) {
    await db.schema.dropType(t).execute()
  }
}
