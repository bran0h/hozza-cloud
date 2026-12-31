import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MULTIPART_PART_SIZE, partCountFor } from '~~/server/utils/r2'

/**
 * Above roughly 100 MB a single PUT is a single point of failure: one dropped
 * connection at 90% means starting over, with no granularity to resume from.
 *
 * The arithmetic here is the part of multipart that can be tested without
 * touching the bucket — and getting it wrong means either a truncated object or
 * a part count S3 refuses to assemble.
 */
describe('part arithmetic', () => {
  const MB = 1024 * 1024

  it('never asks for zero parts', () => {
    // An empty file still needs one part, or there is nothing to complete.
    expect(partCountFor(0)).toBe(1)
    expect(partCountFor(1)).toBe(1)
  })

  it('covers the whole file, including a short last part', () => {
    for (const size of [1, 5 * MB, 100 * MB, 1024 * MB, 4999 * MB]) {
      const parts = partCountFor(size)
      // The last part may be short; what matters is that nothing is left over.
      expect(parts * MULTIPART_PART_SIZE, `${size} bytes in ${parts} parts`).toBeGreaterThanOrEqual(
        size,
      )
      expect((parts - 1) * MULTIPART_PART_SIZE, `${size} wastes a part`).toBeLessThan(size)
    }
  })

  it('stays well inside the 10,000-part ceiling at the size limit', () => {
    // 5 GB is the configured max_upload_bytes; S3 refuses to complete beyond
    // 10,000 parts, and a part count near that is a very large response too.
    expect(partCountFor(5 * 1024 * MB)).toBeLessThan(200)
  })

  it('uses parts at least as large as S3 requires', () => {
    // Every part but the last must be ≥5 MB, or the assembly is rejected.
    expect(MULTIPART_PART_SIZE).toBeGreaterThanOrEqual(5 * MB)
  })
})

describe('the client follows the plan it is given', () => {
  const uploader = readFileSync(resolve(__dirname, '../../app/composables/useUploader.ts'), 'utf8')

  it('does not decide for itself whether to use multipart', () => {
    /*
     * The threshold is a setting an admin can change; a client that made the
     * choice would keep using whichever it shipped with. The server sends a
     * part plan or a single URL, and the client does as it is told.
     */
    expect(uploader).toMatch(/if \(ticket\.multipart\)/)
    expect(uploader).not.toMatch(/multipart_threshold/)
  })

  it('reads the ETag each part needs for assembly', () => {
    expect(uploader).toMatch(/getResponseHeader\('ETag'\)/)
  })

  it('says what to fix when the ETag is hidden', () => {
    // R2 must list ETag in its CORS exposed headers, or every large upload
    // fails at the final step with nothing obviously wrong.
    expect(uploader).toMatch(/CORS exposed headers/)
  })

  it('abandons the parts when an upload is cancelled', () => {
    // Otherwise a cancelled 4 GB upload keeps paying for what landed.
    const cancel = uploader.slice(uploader.indexOf('function cancel('))
    expect(cancel.slice(0, cancel.indexOf('\n  }'))).toMatch(/method: 'DELETE'/)
  })
})

/**
 * The bucket policy is not something the app can enforce at runtime, so it is
 * asserted here instead: without `ETag` in ExposeHeaders the browser hides the
 * part identifier and **every** large upload fails at the assembly step with
 * nothing obviously wrong.
 */
describe('the committed CORS policy supports multipart', () => {
  const policy = JSON.parse(
    readFileSync(resolve(__dirname, '../../r2-cors.json'), 'utf8'),
  ) as Array<{ AllowedMethods: string[]; ExposeHeaders: string[] }>

  it('exposes ETag, which the parts are identified by', () => {
    for (const rule of policy) {
      expect(rule.ExposeHeaders, 'the browser cannot read a hidden ETag').toContain('ETag')
    }
  })

  it('allows the PUT that carries each part', () => {
    for (const rule of policy) {
      expect(rule.AllowedMethods).toContain('PUT')
    }
  })
})

/**
 * `patch()` is immutable: it rebuilds the queue with a new object rather than
 * mutating the existing one. So an `item` a function is already holding never
 * gains the fields patched after it was captured.
 *
 * That is not theoretical — `uploadInParts` read `item.fileId`, which was still
 * null, and posted to `/api/files/null/multipart/complete`. All four parts had
 * uploaded; only the final assembly failed.
 */
describe('a captured item never sees later patches', () => {
  const uploader = readFileSync(resolve(__dirname, '../../app/composables/useUploader.ts'), 'utf8')

  it('patch replaces the item rather than mutating it', () => {
    // The premise. If this ever changes, the rule below stops mattering.
    expect(uploader).toMatch(/next\[at\] = \{ \.\.\.item, \.\.\.p \}/)
  })

  it('takes the file id as an argument instead of reading it back', () => {
    const fn = uploader.slice(uploader.indexOf('async function uploadInParts('))
    // The comment in there quotes the bug in order to explain it, so scan the
    // code rather than the prose.
    const body = fn.slice(0, fn.indexOf('\n  }')).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(body, 'item.fileId is null for the whole of this call').not.toMatch(/item\.fileId/)
    expect(body).toMatch(/\$\{fileId\}\/multipart\/complete/)
  })

  it('and is given the id from the ticket at the call site', () => {
    expect(uploader).toMatch(/uploadInParts\(item, ticket\.multipart, ticket\.fileId\)/)
  })

  it('reads a fresh item when cancelling, which is why that one is safe', () => {
    // cancel() looks the item up in the live array rather than closing over it.
    const cancel = uploader.slice(uploader.indexOf('function cancel('))
    const body = cancel.slice(0, cancel.indexOf('\n  }'))
    expect(body).toMatch(/items\.value\.find\(/)
  })
})
