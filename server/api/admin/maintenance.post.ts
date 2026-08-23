import { z } from 'zod'

const Body = z.object({
  task: z.enum(['purge-trash', 'sweep-uploads', 'both']).default('both'),
  dryRun: z.boolean().default(false),
})

/**
 * Runs the storage maintenance routines.
 *
 * Two ways in, because how it gets scheduled depends on the host: an admin can
 * trigger it from the app, and an external scheduler can call it with
 * `Authorization: Bearer <NUXT_CRON_SECRET>` — a platform with no persistent
 * process has no other way to run a cron.
 */
export default defineEventHandler(async (event) => {
  const secret = useRuntimeConfig().cronSecret
  const provided = getHeader(event, 'authorization')?.replace(/^Bearer\s+/i, '')

  // A configured secret is the only thing that lets an unauthenticated caller
  // through; without one, the endpoint is admin-only.
  const viaCron = Boolean(secret) && provided === secret
  if (!viaCron) await requireAdmin(event)

  const body = await parseBody(event, Body)
  const run = { purgeTrash: null as any, sweepUploads: null as any }

  if (body.task === 'purge-trash' || body.task === 'both') {
    run.purgeTrash = await purgeTrash(event, { dryRun: body.dryRun })
  }
  if (body.task === 'sweep-uploads' || body.task === 'both') {
    run.sweepUploads = await sweepPendingUploads(event, { dryRun: body.dryRun })
  }

  if (!body.dryRun) {
    await audit(event, 'maintenance.run', 'system', undefined, {
      task: body.task,
      viaCron,
      purged: run.purgeTrash?.removed ?? 0,
      swept: run.sweepUploads?.removed ?? 0,
    })
  }

  return { ...run, dryRun: body.dryRun }
})
