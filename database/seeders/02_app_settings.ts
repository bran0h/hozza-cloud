import { type Kysely, sql } from 'kysely'

const DEFAULTS: Record<string, unknown> = {
  max_upload_bytes: 5_368_709_120,      // 5 GiB
  multipart_threshold_bytes: 104_857_600, // 100 MiB
  default_quota_bytes: 21_474_836_480,  // 20 GiB
  trash_retention_days: 30,
  signup_mode: 'invite_only',
}

/** `do nothing` on conflict: never clobber a value an admin changed in the UI. */
export async function run(db: Kysely<any>): Promise<void> {
  for (const [key, value] of Object.entries(DEFAULTS)) {
    await sql`
      insert into public.app_settings (key, value)
      values (${key}, ${JSON.stringify(value)}::jsonb)
      on conflict (key) do nothing
    `.execute(db)
  }
}
