import { createHash, randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'

const COOKIE = 'share-visitor'
const MAX_AGE = 60 * 60 * 24 * 365

/**
 * A stable, anonymous identity for someone using an upload link.
 *
 * Uploads through a public link are attributed to the link's creator, so
 * `owner_id` cannot answer "is this yours?" — but a visitor still needs to be
 * able to remove a file they just added by mistake, and must not be able to
 * remove anyone else's.
 *
 * The cookie is the credential, so it is a CSPRNG value and only its hash is
 * ever written to a row. It is not an account: clearing cookies means losing
 * the ability to delete those files, which is the right trade for not asking a
 * visitor to sign in.
 */
export function visitorHash(event: H3Event, create = false): string | null {
  let raw = getCookie(event, COOKIE)

  if (!raw) {
    if (!create) return null
    raw = randomBytes(32).toString('base64url')
    setCookie(event, COOKIE, raw, {
      httpOnly: true,
      sameSite: 'lax',
      secure: !import.meta.dev,
      path: '/',
      maxAge: MAX_AGE,
    })
  }

  return createHash('sha256').update(raw).digest('hex')
}

/**
 * Whether a row was added by this visitor.
 *
 * A row with no `visitor_hash` predates the link or came from the owner's own
 * drive, so it belongs to nobody here and the answer is always no.
 */
export function isOwnedByVisitor(event: H3Event, row: { visitor_hash?: string | null }): boolean {
  const mine = visitorHash(event)
  return Boolean(mine && row.visitor_hash && row.visitor_hash === mine)
}
