/** Registered by the desktop app; see desktop/src-tauri/tauri.conf.json. */
const SCHEME = 'hozzacloud'

/**
 * The page a browser shows after signing in on behalf of the desktop app.
 *
 * Google refuses to sign anyone in inside an embedded webview, so the app opens
 * the system browser and the OAuth code has to travel back. The code is useless
 * on its own: exchanging it takes the PKCE verifier, which never left the app.
 *
 * A server route rather than a Vue page on purpose. The Supabase client runs on
 * every page and would try to redeem the code here, in the wrong browser.
 */
export function desktopCallbackPage(code: unknown): { status: number; html: string } {
  // Interpolated into HTML and a script below, so only the shape a code has.
  if (typeof code !== 'string' || !/^[\w-]{1,256}$/.test(code)) {
    return {
      status: 400,
      html: page(
        'Sign-in did not finish',
        '<p>Go back to Hozzacloud on your computer and try again.</p>',
      ),
    }
  }

  const url = `${SCHEME}://auth-callback?code=${code}`
  return {
    status: 200,
    html: page(
      'You are signed in',
      `<p>Continue in the Hozzacloud app. You can close this tab.</p>
<p><a href="${url}">Open Hozzacloud</a></p>
<script>location.href = ${JSON.stringify(url)}</script>`,
    ),
  }
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · hozza cloud</title>
<style>
:root { color-scheme: light dark }
body { font: 15px/1.5 system-ui, sans-serif; display: grid; place-content: center; min-height: 90vh; text-align: center }
h1 { font-size: 20px }
</style>
</head>
<body><h1>${title}</h1>${body}</body>
</html>`
}
