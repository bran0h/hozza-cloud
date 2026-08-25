import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Emptying a large trash has to outlive the request, and the browser.
 *
 * First it was one request doing everything: 500 files is a thousand sequential
 * R2 deletes, which ran past the 60-second function limit and answered
 * `Vercel Runtime Timeout Error` over a delete that had partly succeeded.
 *
 * Then it was the page looping over short batches. Each call was fine, but the
 * job belonged to a component — navigating away, closing the tab or shutting the
 * machine down abandoned whatever was left, with nothing recording it.
 *
 * So the request is written to the database and drained by whoever calls next.
 * These tests pin the properties that make that true.
 */
const ROOT = process.cwd()
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

const purge = read('server/api/trash/purge.post.ts')
const drain = read('server/api/trash/drain.post.ts')
const maintenance = read('server/utils/maintenance.ts')
const listing = read('server/api/trash/index.get.ts')
const restore = read('server/api/trash/restore.post.ts')
const task = read('server/tasks/storage/maintenance.ts')
const page = read('app/pages/trash.vue')

describe('the request is recorded before anything is deleted', () => {
  it('stamps the rows rather than deleting them inline', () => {
    expect(purge).toContain('purge_requested_at: now')
  })

  it('has a migration behind it', () => {
    const files = readFileSync(
      resolve(ROOT, 'database/migrations/20260825_201006_add_purge_queue.ts'),
      'utf8',
    )
    expect(files).toContain('add column if not exists purge_requested_at')
    // Partial, because the queue is empty nearly all the time.
    expect(files).toMatch(/create index[\s\S]*where purge_requested_at is not null/)
  })

  it('does not let a client stamp the column itself', () => {
    // A client that could write it could queue anything RLS lets it see for
    // destruction; scheduling goes through the endpoint, which checks ownership.
    const migration = read('database/migrations/20260825_201006_add_purge_queue.ts')
    expect(migration).toContain('grant select (purge_requested_at)')
    expect(migration).not.toMatch(/grant update \(purge_requested_at\)/)
  })

  it('queues a named folder’s contents too', () => {
    /*
     * Otherwise the drain deadlocks: a folder is only safe to delete once no
     * files remain beneath it, so a queued folder whose children were never
     * queued could never go — and its children would sit in the trash under a
     * parent that is no longer listed.
     */
    expect(purge).toContain("overlaps('ancestor_ids', body.folderIds)")
    expect(purge).toMatch(/folder_id\.in\./)
  })

  it('still refuses to touch anything that is not the caller’s own trash', () => {
    expect(purge).toContain("eq('owner_id', user.id)")
    expect(purge).toContain("not('deleted_at', 'is', null)")
  })
})

describe('the queue is drained by whoever gets there first', () => {
  it('shares one bounded routine', () => {
    expect(maintenance).toContain('export async function purgeRequested')
    expect(purge).toContain('purgeRequested(event, {')
    expect(drain).toContain('purgeRequested(event, {')
  })

  it('deletes objects several at a time', () => {
    // The serial loop was the original timeout.
    expect(maintenance).toContain('DELETE_CONCURRENCY')
  })

  it('spends its budget on files before folders', () => {
    // Deleting a folder row cascades to the file rows inside it, and a file row
    // that goes that way takes the only reference to its R2 object with it.
    const fn = maintenance.slice(maintenance.indexOf('export async function purgeRequested'))
    expect(fn.indexOf("from('files')")).toBeLessThan(fn.indexOf("from('folders')"))
    expect(fn).toContain('const budget = limit - ids.length')
  })

  it('will not delete a folder that still holds files', () => {
    expect(maintenance).toContain('foldersStillHoldingFiles')
  })

  it('is finished by a scheduler, not only by a browser', () => {
    const cron = read('server/api/cron/purge-queue.ts')
    expect(cron).toContain('purgeRequested')
    // A wall-clock budget, so one run cannot overrun the function's own limit.
    expect(cron).toContain('BUDGET_MS')
    expect(cron).toContain('requireCronOrAdmin')
  })

  it('has its own cron entry, not the nightly housekeeping slot', () => {
    /*
     * Its own entry so its cadence can be raised without touching the nightly
     * run. Daily for now — a Vercel Hobby plan rejects sub-daily schedules at
     * deploy time — which is affordable only because queued items are invisible
     * from the moment they are queued.
     */
    const crons = JSON.parse(read('vercel.json')).crons as Array<{
      path: string
      schedule: string
    }>
    const queue = crons.find((c) => c.path.includes('purge-queue'))
    expect(queue, 'no cron entry for the purge queue').toBeTruthy()
    expect(queue!.schedule).not.toBe(crons.find((c) => c.path.includes('maintenance'))!.schedule)
  })

  it('is not also done by the nightly run', () => {
    // Two schedules racing for the same rows buys nothing; the nightly task is
    // for work nobody is waiting on.
    expect(task).not.toContain('purgeRequested')
    const admin = read('server/api/admin/maintenance.ts')
    expect(admin).toContain("body.task === 'purge-requested'")
    expect(admin).not.toMatch(/task === 'purge-requested' \|\| body\.task === 'both'/)
  })

  it('can be run on demand from the admin task list', () => {
    expect(read('server/api/admin/maintenance.ts')).toContain("'purge-requested'")
  })

  it('drains only the caller’s own queue from a request', () => {
    expect(drain).toContain('ownerId: user.id')
    expect(purge).toContain('ownerId: user.id')
  })
})

describe('queued items behave as already deleted', () => {
  it('are gone from the trash listing', () => {
    expect(listing).toContain("is('purge_requested_at', null)")
  })

  it('are gone from the trash count on the dashboard', () => {
    expect(read('server/api/dashboard.get.ts')).toContain("is('purge_requested_at', null)")
  })

  it('no longer take up storage as far as anyone can see', () => {
    /*
     * `used_bytes` is maintained by a trigger on row delete, so it does not move
     * until the drain runs. Left alone, that made the deferral visible in the
     * worst way: the trash empties, the bar does not budge, and an upload into
     * the space just cleared is refused for being over quota.
     */
    const usage = read('server/utils/storageUsed.ts')
    expect(usage).toContain('pending_purge_bytes')
    expect(usage).toContain('Math.max(0, raw - queuedBytes)')

    for (const path of [
      'server/api/me.get.ts',
      'server/api/dashboard.get.ts',
      'server/api/folders/[id]/uploads.post.ts',
    ]) {
      const source = read(path)
      expect(source, `${path} does not go through usageFor`).toContain('usageFor(event')
      // The raw column must not be read here at all — selecting it is how it
      // ends up reported by accident.
      expect(source, `${path} still selects used_bytes`).not.toMatch(/select\([^)]*used_bytes/)
    }
  })

  it('cannot be restored', () => {
    // The drain removes R2 objects before the row, so restoring one would put
    // an empty file back in the drive.
    expect(restore.match(/is\('purge_requested_at', null\)/g)?.length ?? 0).toBeGreaterThanOrEqual(
      3,
    )
  })

  it('are still counted, so the page can say what is happening', () => {
    expect(listing).toContain('pendingPurge')
  })
})

describe('the page does not own the work', () => {
  it('makes one request and does not loop over batches itself', () => {
    expect(page).toContain('async function requestPurge')
    expect(page).not.toMatch(/for \(let i = 0; i < queue\.length/)
    expect(page).not.toContain('d.loading = true')
  })

  it('says nothing about a queue', () => {
    // The whole point of deferring it: as far as anyone can see, the items are
    // deleted. Telling them it will finish later is the one thing that would
    // make a slow delete feel like an unreliable one.
    expect(page).toContain("message.success('Deleted')")
    expect(page).not.toMatch(/in the background/)
    expect(page).not.toMatch(/\{\{ pendingPurge/)
  })

  it('picks up a queue left behind by an earlier visit', () => {
    // Someone who emptied a big trash and closed the tab makes their next visit
    // finish it, rather than waiting for the cron.
    expect(page).toMatch(/watch\(pendingPurge/)
  })

  it('treats its own draining as optional', () => {
    const fn = page.slice(page.indexOf('async function keepDraining'))
    expect(fn.slice(0, fn.indexOf('\n}\n'))).toContain('catch')
  })
})
