export interface ShareOptions {
  permission: 'read' | 'upload'
  useExpiry: boolean
  expiresAt: number | null
  usePassword: boolean
  password: string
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
