import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8')
const endpoint = read('server/api/photos.get.ts')
const page = read('app/pages/photos.vue')
const uploader = read('app/composables/useUploader.ts')
const migration = read('database/migrations/20260824_130403_add_photo_taken_at.ts')

/**
 * A folder tree is the wrong shape for photographs. The timeline is a second way
 * to look at the same files, which means the date it groups by has to be the
 * date the picture was made — not the date it happened to be uploaded.
 */
describe('what the timeline orders by', () => {
  it('prefers the taken date and falls back to the upload date', () => {
    /*
     * Grouping on created_at alone would collapse an imported library into the
     * month it was imported, which is the exact case this exists for. A photo
     * with no EXIF still has to appear somewhere sensible rather than vanish.
     */
    /*
     * One generated column, not two `order` calls: ordering by taken_at and then
     * created_at looks equivalent and is not — it puts every dated row above
     * every undated one, so a 2019 holiday sat above yesterday's screenshot. The
     * integration suite caught exactly that.
     */
    expect(endpoint).toMatch(/\.order\('timeline_at', \{ ascending: false \}\)/)
    expect(endpoint).not.toMatch(/\.order\('taken_at'/)
    expect(endpoint).toMatch(/at: f\.timeline_at/)
  })

  it('says whether the date is real or a stand-in', () => {
    // So the UI can explain an oddly-placed photo instead of looking wrong.
    expect(endpoint).toMatch(/dated: Boolean\(f\.taken_at\)/)
    expect(page).toMatch(/no date in the file/)
  })

  it('is indexed on that expression, not on the column', () => {
    // An index on taken_at alone cannot serve `order by coalesce(...)`.
    expect(migration).toMatch(/\(coalesce\(taken_at, created_at\)\) desc/)
  })

  it('pages by cursor rather than offset', () => {
    // A timeline is scrolled, and an offset walk repeats a row the moment
    // anything is added.
    expect(endpoint).toMatch(/nextBefore/)
    expect(endpoint).not.toMatch(/\.range\(/)
  })

  it('applies the cursor to the same column it orders by', () => {
    // Which is the point of making the expression a column: one comparison
    // instead of "earlier taken_at, or none and earlier created_at".
    expect(endpoint).toMatch(/query\.lt\('timeline_at', before\)/)
  })

  it('only lists pictures and clips', () => {
    expect(endpoint).toMatch(/mime_type\.like\.image\/%,mime_type\.like\.video\/%/)
  })

  it("and only the caller's own", () => {
    // Folding somebody else's holiday into your timeline is a product decision,
    // not something to do silently.
    expect(endpoint).toMatch(/\.eq\('owner_id', user\.id\)/)
  })
})

describe('where the date comes from', () => {
  it('is read from the head of the file, not the whole photograph', () => {
    // EXIF sits in the APP1 segment right after the JPEG marker, so 128 KB of a
    // 40 MB photo is enough.
    expect(uploader).toMatch(/item\.file\.slice\(0, 131_072\)/)
  })

  it('never costs an upload', () => {
    const block = uploader.slice(uploader.indexOf('let takenAt'))
    expect(block.slice(0, block.indexOf('\n      }'))).toMatch(/catch \{/)
  })

  it('is filled in server-side for what the browser cannot read', () => {
    /*
     * Everything already in the drive predates this, and HEIC keeps its metadata
     * in ISO-BMFF boxes the client parser does not read — libvips does.
     */
    const maintenance = read('server/utils/maintenance.ts')
    expect(maintenance).toMatch(/export async function backfillTakenAt/)
    expect(maintenance).toMatch(/readExifDate\(new Uint8Array\(meta\.exif\)\)/)
  })

  it('uses one definition of what the tags mean', () => {
    // The same parser on both sides, rather than two opinions about EXIF.
    expect(read('server/utils/maintenance.ts')).toMatch(/from '~~\/shared\/exifDate'/)
    expect(uploader).toMatch(/from '~~\/shared\/exifDate'/)
  })
})

describe('the page', () => {
  it('groups into months without re-sorting', () => {
    // The endpoint already sorted; a second opinion here could disagree once
    // pagination is involved.
    expect(page).toMatch(/const months = computed/)
    expect(page.slice(page.indexOf('const months = computed'))).not.toMatch(/\.sort\(/)
  })

  it('steps through the whole roll in the viewer, not just one month', () => {
    expect(page).toMatch(/:files="photos as any\[\]"/)
  })
})
