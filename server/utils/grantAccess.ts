import type { H3Event } from 'h3'

/**
 * Sharing a folder with an email address implies that person may open the app, so
 * they get the `cloud` role: now if they already have an account, otherwise at their
 * first sign-in. The role logic itself lives in auth.hozza.dev's migrations
 * (`grant_role_to_email`); this only calls it.
 *
 * Best effort. The share has already been written, so a failure here must not make
 * the request fail; it is logged, and an admin can grant the role at auth.hozza.dev.
 * Before that migration is applied the function does not exist (PGRST202), which is
 * expected and not worth a log line.
 */
export async function grantCloudToEmails(event: H3Event, emails: string[]): Promise<void> {
  const db = adminDb(event)
  await Promise.all(
    [...new Set(emails.map((e) => e.trim().toLowerCase()))].map(async (email) => {
      const { error } = await db.rpc('grant_role_to_email', { p_email: email, p_role: 'cloud' })
      if (error && error.code !== 'PGRST202') {
        console.error(`[share] could not give ${email} the cloud role: ${error.message}`)
      }
    }),
  )
}
