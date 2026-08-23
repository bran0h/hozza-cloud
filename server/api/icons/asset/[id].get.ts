/**
 * Serves an uploaded icon.
 *
 * Deliberately unauthenticated: these are decoration, they are equally visible
 * on the anonymous /s/:token pages, and requiring a session would make icons
 * vanish for exactly the visitors least able to explain why.
 *
 * The content was sanitised on the way in (see svgSanitize), and the headers
 * below are the second line of defence if anything ever gets past it.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw createError({ statusCode: 404 })

  const svg = await getObjectText(keyFor.icon(id))
  if (!svg) throw createError({ statusCode: 404, message: 'No such icon' })

  setResponseHeaders(event, {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    // Keys are immutable — a replacement gets a new id — so this can be forever.
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'X-Content-Type-Options': 'nosniff',
  })
  return svg
})
