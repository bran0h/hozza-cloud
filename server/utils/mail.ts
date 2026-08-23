import nodemailer, { type Transporter } from 'nodemailer'

interface MailMessage {
  to: string | string[]
  subject: string
  html: string
  replyTo?: string
}

export interface MailResult {
  sent: boolean
  /** Why nothing was sent, when it wasn't. */
  reason?: string
}

let transporter: Transporter | null = null

/**
 * One reused SMTP connection pool.
 *
 * Namecheap's Private Email, like most hosted SMTP, limits how often you may
 * open a connection. Dialling out per message is what gets a sender throttled
 * or temporarily blocked, so the transport is created once and held.
 */
function getTransport(): Transporter | null {
  const { smtp } = useRuntimeConfig()
  if (!smtp?.host || !smtp?.user || !smtp?.pass) return null
  if (transporter) return transporter

  const port = Number(smtp.port) || 465

  transporter = nodemailer.createTransport({
    host: smtp.host,
    port,
    // 465 is implicit TLS; 587 starts plaintext and upgrades via STARTTLS.
    // Getting this pair wrong is the usual cause of a connection that hangs
    // rather than failing.
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: smtp.user, pass: smtp.pass },
    pool: true,
    maxConnections: 2,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })

  return transporter
}

/**
 * Sends transactional mail over SMTP.
 *
 * Supabase only sends *auth* email — confirmations, resets, invites. A "someone
 * shared a folder with you" notice is ordinary mail and needs its own sender.
 *
 * Unconfigured, this is a no-op that says so rather than throwing: sharing must
 * keep working on an install with no mail set up, and the caller reports
 * `emailed: false` so the owner knows to pass the link on themselves.
 */
export async function sendMail(message: MailMessage): Promise<MailResult> {
  const { smtp } = useRuntimeConfig()
  const transport = getTransport()

  if (!transport) return { sent: false, reason: 'no_provider' }

  // Most hosted SMTP rejects a From that is not the authenticated mailbox, so
  // fall back to the login address rather than sending something refused.
  const from = smtp.from || smtp.user

  try {
    const info = await transport.sendMail({
      from,
      to: Array.isArray(message.to) ? message.to.join(', ') : message.to,
      subject: message.subject,
      html: message.html,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    })
    return { sent: Boolean(info?.accepted?.length) }
  } catch (err: any) {
    console.warn('[mail] send failed:', err?.message ?? err)
    return { sent: false, reason: 'send_failed' }
  }
}

/** Opens a connection and authenticates, without sending anything. */
export async function verifyMail(): Promise<MailResult> {
  const transport = getTransport()
  if (!transport) return { sent: false, reason: 'no_provider' }
  try {
    await transport.verify()
    return { sent: true }
  } catch (err: any) {
    return { sent: false, reason: err?.message ?? 'verify_failed' }
  }
}
