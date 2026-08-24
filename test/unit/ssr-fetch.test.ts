import { readFileSync, globSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A bare `$fetch` on the server issues an internal request carrying none of the
 * caller's headers, so any endpoint behind `requireUser()` answers 401 during
 * SSR. The call site sees "no data" and draws its own conclusion — which is how
 * a hard reload of /admin produced a 404 for an actual admin: the route guard
 * read the 401 as "not an admin" and threw.
 *
 * Anything fetching an authenticated endpoint from a composable has to forward
 * the cookie explicitly. `useRequestFetch()` would do it too, but its return
 * type is generic over every API route and TypeScript gives up once enough
 * routes exist ("excessive stack depth").
 */
const APP = resolve(__dirname, '../../app')

const sources = globSync('{composables,middleware}/**/*.ts', { cwd: APP }).map((rel) => ({
  rel: `app/${rel}`,
  src: readFileSync(resolve(APP, rel), 'utf8'),
}))

/** Endpoints that require a session. `/api/icons` deliberately does not. */
const PUBLIC = ['/api/icons']

/**
 * Files whose fetches cannot run during SSR, with the reason.
 *
 * An allowlist rather than a looser pattern: every upload begins with a user
 * picking a file, so those calls only ever happen in the browser — but a new
 * bare fetch in a composable that *does* run in setup still trips this.
 */
const CLIENT_ONLY = ['useUploader.ts']

describe('SSR fetches carry the caller session', () => {
  it('reads the composables', () => {
    expect(sources.length).toBeGreaterThan(3)
  })

  it('forwards cookies wherever it $fetches an authenticated endpoint', () => {
    const offenders: string[] = []

    for (const { rel, src } of sources) {
      if (CLIENT_ONLY.some((f) => rel.endsWith(f))) continue

      // Only files that can run during SSR are at risk.
      const guarded =
        /import\.meta\.server/.test(src) && /useRequestHeaders\(\s*\[\s*'cookie'/.test(src)

      for (const m of src.matchAll(/\$fetch<[^>]*>\(\s*(['"`])([^'"`]+)\1/g)) {
        const url = m[2]!
        if (PUBLIC.some((p) => url.startsWith(p))) continue
        if (!guarded) offenders.push(`${rel} → ${url}`)
      }
    }

    expect(offenders, 'a bare $fetch during SSR is a 401 the caller misreads').toEqual([])
  })

  it('the profile fetch specifically, since /admin depends on it', () => {
    const profile = sources.find((s) => s.rel.endsWith('useProfile.ts'))!.src
    expect(profile).toMatch(/useRequestHeaders\(\['cookie'\]\)/)
    expect(profile).toMatch(/\$fetch<Profile>\('\/api\/me', \{ headers \}\)/)
  })
})
