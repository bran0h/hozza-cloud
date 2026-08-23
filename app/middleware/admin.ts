/**
 * Gate for /admin/*.
 *
 * Cosmetic only — every admin endpoint calls requireAdmin() for itself. This
 * exists so a non-admin who guesses the URL gets an honest 404 instead of a
 * page of failed requests.
 */
export default defineNuxtRouteMiddleware(async () => {
  const { load } = useProfile()
  const profile = await load()

  if (profile?.role !== 'admin') {
    // 404 rather than 403: whether this app has an admin area is not something
    // an ordinary account needs confirmed.
    throw createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
  }
})
