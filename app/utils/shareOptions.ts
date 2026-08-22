export interface ShareOptions {
  permission: 'read' | 'upload'
  useExpiry: boolean
  expiresAt: number | null
  usePassword: boolean
  password: string
}

/** Mirrors the server's `z.string().min(4)` on share passwords. */
export const MIN_SHARE_PASSWORD = 4

/**
 * Returns the reason the options cannot be submitted, or null when they can.
 * Catching this in the dialog means the user sees which field is wrong instead
 * of a rejected request after the fact.
 */
export function validateShareOptions(o: ShareOptions): string | null {
  if (o.usePassword && o.password && o.password.length < MIN_SHARE_PASSWORD) {
    return `Password must be at least ${MIN_SHARE_PASSWORD} characters`
  }
  return null
}

export function emptyShareOptions(): ShareOptions {
  return { permission: 'read', useExpiry: false, expiresAt: null, usePassword: false, password: '' }
}

/**
 * Turns the form state into the API body.
 *
 * Lives beside the type rather than in either dialog so the two places that
 * build a share cannot drift on how `expiresAt` and `password` are encoded.
 */
export function toSharePayload(o: ShareOptions) {
  return {
    permission: o.permission,
    expiresAt: o.useExpiry && o.expiresAt ? new Date(o.expiresAt).toISOString() : null,
    password: o.usePassword && o.password ? o.password : null,
  }
}
