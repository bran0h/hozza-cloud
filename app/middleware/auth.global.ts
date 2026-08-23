/** Routes reachable without a session. Public share links must stay open. */
const PUBLIC = [
  /^\/login$/,
  /^\/confirm$/,
  /^\/signup$/,
  /^\/forgot-password$/,
  // The recovery link lands here with a session in the URL fragment.
  /^\/reset-password$/,
  /^\/s(\/|$)/,
]

/**
 * Is there a Supabase session cookie on this request?
 *
 * @supabase/ssr stores the session in a readable cookie named
 * `sb-<ref>-auth-token`, chunked with `.0`/`.1` suffixes when large.
 */
function hasAuthCookie(): boolean {
  const raw = import.meta.server ? (useRequestHeaders(['cookie']).cookie ?? '') : document.cookie
  return /(?:^|;\s*)sb-[^=;]*-auth-token(?:\.\d+)?=/.test(raw)
}

/**
 * Safety net for a cookie that never resolves into a session — revoked,
 * corrupt, or from another project. Without it the user would sit on a page
 * whose every request answers 401.
 */
let pending: ReturnType<typeof setTimeout> | null = null
function scheduleSessionCheck(next: string) {
  if (pending) return
  pending = setTimeout(() => {
    pending = null
    const user = useSupabaseUser()
    if (!user.value) navigateTo({ path: '/login', query: { next } })
  }, 5000)
}

/**
 * Replaces the module's own `redirect: true` middleware, which bounces to
 * /login the moment `useSupabaseSession()` reads null.
 *
 * Null does not mean signed out. On a reload with an expired access token it
 * means "the refresh has not finished yet", and the bounce produced a visible
 * trip to the login page and back on every cold load.
 *
 * The difference here: a session cookie counts as "signing in", not "signed
 * out". If it turns out to be dead, the watcher above corrects course — a rare
 * fallback rather than the normal path.
 */
export default defineNuxtRouteMiddleware((to) => {
  if (PUBLIC.some((re) => re.test(to.path))) return

  const session = useSupabaseSession()
  if (session.value) return

  if (hasAuthCookie()) {
    if (import.meta.client) scheduleSessionCheck(to.fullPath)
    return
  }

  return navigateTo({ path: '/login', query: to.path === '/' ? undefined : { next: to.fullPath } })
})
