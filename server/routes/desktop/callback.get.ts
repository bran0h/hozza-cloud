/** Where Supabase returns to when the desktop app started the sign-in. */
export default defineEventHandler((event) => {
  const { status, html } = desktopCallbackPage(getQuery(event).code)
  setResponseStatus(event, status)
  setResponseHeaders(event, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  })
  return html
})
