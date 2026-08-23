interface ShareEmailInput {
  folderName: string
  sharedByName: string
  sharedByEmail: string
  url: string
  canUpload: boolean
  expiresAt?: string | null
}

/**
 * Folder names are user input and this goes to somebody else's inbox, so every
 * interpolated value is escaped.
 */
const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )

const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`
const MUTED = `margin:14px 0 0;font:400 12px/1.6 ${FONT};color:#8a8a92;`

/**
 * "A folder has been shared with you" notice.
 *
 * Tables and inline styles, matching supabase/email-templates: Outlook ignores
 * flex and grid, and Gmail strips <style> blocks from the head.
 */
export function folderSharedEmail(input: ShareEmailInput): { subject: string; html: string } {
  const folder = escapeHtml(input.folderName)
  const who = escapeHtml(input.sharedByName || input.sharedByEmail)
  const url = escapeHtml(input.url)

  const permission = input.canUpload
    ? 'You can view, download and add files.'
    : 'You can view and download what is inside.'

  const expiry = input.expiresAt
    ? `<p style="${MUTED}">Access ends on ${escapeHtml(
        new Date(input.expiresAt).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }),
      )}.</p>`
    : ''

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>${who} shared &ldquo;${folder}&rdquo; with you</title>
  </head>
  <body style="margin:0;padding:0;background:#f5f5f5;-webkit-font-smoothing:antialiased;">
    <span style="display:none;font-size:0;line-height:0;max-height:0;opacity:0;overflow:hidden;">
      ${who} shared a folder with you on Hozzacloud.
    </span>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f5f5f5;padding:32px 16px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background:#ffffff;border-radius:12px;border:1px solid #e6e6e6;overflow:hidden;">
          <tr><td style="padding:28px 32px 8px;">
            <div style="font:700 20px/1.2 ${FONT};color:#101014;">Hozza<span style="color:#3b82f6;">cloud</span></div>
            <div style="font:500 10px/1.4 ${FONT};color:#8a8a92;letter-spacing:.08em;text-transform:uppercase;padding-top:2px;">Custom cloud infrastructure</div>
          </td></tr>
          <tr><td style="padding:16px 32px 0;">
            <h1 style="margin:0 0 12px;font:600 19px/1.35 ${FONT};color:#101014;">${who} shared &ldquo;${folder}&rdquo; with you</h1>
            <p style="margin:0 0 12px;font:400 14px/1.65 ${FONT};color:#3a3a42;">${permission}</p>
          </td></tr>
          <tr><td style="padding:24px 32px 8px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
              <tr><td align="center" bgcolor="#3b82f6" style="border-radius:8px;">
                <a href="${url}" style="display:block;padding:13px 24px;font:600 15px/1 ${FONT};color:#ffffff;text-decoration:none;border-radius:8px;">Open the folder</a>
              </td></tr>
            </table>
          </td></tr>
          <tr><td style="padding:16px 32px 28px;">
            <p style="margin:0 0 6px;font:400 12px/1.6 ${FONT};color:#8a8a92;">If the button does not work, paste this into your browser:</p>
            <p style="margin:0;font:400 12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:#3b82f6;word-break:break-all;">${url}</p>
            ${expiry}
            <p style="${MUTED}">Sign in with this email address — access is matched on it. If you do not have an account yet, create one with the same address.</p>
          </td></tr>
        </table>
        <p style="max-width:480px;margin:16px auto 0;font:400 11px/1.6 ${FONT};color:#9a9aa2;text-align:center;">Sent because ${who} shared a folder with this address.</p>
      </td></tr>
    </table>
  </body>
</html>`

  return { subject: `${who} shared "${input.folderName}" with you`, html }
}
