import { z } from 'zod'
import { folderSharedEmail } from '~~/server/emails/folderShared'

const Body = z.object({
  /** Omit to only open a connection and authenticate, sending nothing. */
  to: z.string().email().optional(),
})

/**
 * Checks the SMTP configuration.
 *
 * Without this the only way to find out whether the credentials work is to
 * share a folder with somebody and see whether they ever hear about it.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const body = await parseBody(event, Body)
  const { smtp } = useRuntimeConfig()

  const configured = Boolean(smtp?.host && smtp?.user && smtp?.pass)
  if (!configured) {
    return {
      configured: false,
      message: 'SMTP is not configured — set NUXT_SMTP_HOST, NUXT_SMTP_USER and NUXT_SMTP_PASS.',
    }
  }

  const verified = await verifyMail()
  if (!verified.sent) {
    return {
      configured: true,
      verified: false,
      // Reflects the SMTP server's own words: "Invalid login" and "connection
      // timeout" point at very different mistakes.
      message: verified.reason,
      host: smtp.host,
      port: smtp.port,
    }
  }

  if (!body.to) return { configured: true, verified: true, sent: false, host: smtp.host }

  const { subject, html } = folderSharedEmail({
    folderName: 'Example folder',
    sharedByName: 'Hozzacloud',
    sharedByEmail: String(smtp.from || smtp.user),
    url: `${useRuntimeConfig().public.siteUrl || getRequestURL(event).origin}/drive`,
    canUpload: false,
  })

  const result = await sendMail({ to: body.to, subject: `[test] ${subject}`, html })
  await audit(event, 'mail.test', 'system', undefined, { to: body.to, sent: result.sent })

  return { configured: true, verified: true, sent: result.sent, reason: result.reason }
})
