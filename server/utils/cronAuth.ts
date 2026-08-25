import type { H3Event } from 'h3'

/**
 * Lets a scheduler in, or an admin, and nobody else.
 *
 * Two ways in because how a job gets scheduled depends on the host: an admin can
 * trigger it from the app, and an external scheduler calls it with
 * `Authorization: Bearer <NUXT_CRON_SECRET>` — a platform with no persistent
 * process has no other way to run a cron.
 *
 * Vercel's own `CRON_SECRET` is accepted alongside ours, so one deployment works
 * whether the platform schedules it or something outside does.
 *
 * Returns whether the caller was a scheduler, which is worth recording: an
 * unattended run and an admin poking a button are not the same event.
 */
export async function requireCronOrAdmin(event: H3Event): Promise<boolean> {
  const config = useRuntimeConfig()
  const secrets = [config.cronSecret, process.env.CRON_SECRET].filter(Boolean)
  const provided = getHeader(event, 'authorization')?.replace(/^Bearer\s+/i, '')

  const viaCron = Boolean(provided) && secrets.includes(provided!)
  if (!viaCron) await requireAdmin(event)
  return viaCron
}
