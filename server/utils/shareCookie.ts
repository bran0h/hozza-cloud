import { createHmac, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'

const PREFIX = 'share-ok'
const MAX_AGE = 60 * 60 * 12

function secret(): string {
  const s = useRuntimeConfig().shareCookieSecret
  if (!s) throw createError({ statusCode: 500, message: 'NUXT_SHARE_COOKIE_SECRET is not set' })
  return s
}

function sign(shareId: string): string {
  return createHmac('sha256', secret()).update(shareId).digest('base64url')
}

/**
 * One cookie per share, holding an HMAC of the share id.
 *
 * Scoped to the individual share rather than a single "unlocked" flag, so
 * proving you know one link's password does not unlock every other link.
 * Nothing secret is stored client-side — only a signature we can re-derive.
 */
export function grantShareAccess(event: H3Event, shareId: string) {
  setCookie(event, `${PREFIX}-${shareId}`, sign(shareId), {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev,
    path: '/',
    maxAge: MAX_AGE,
  })
}

export function hasShareAccess(event: H3Event, shareId: string): boolean {
  const raw = getCookie(event, `${PREFIX}-${shareId}`)
  if (!raw) return false
  const expected = Buffer.from(sign(shareId))
  const actual = Buffer.from(raw)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}
