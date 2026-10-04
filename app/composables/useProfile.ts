export interface Profile {
  id: string
  email: string
  fullName?: string | null
  avatarUrl?: string | null
  role: 'admin' | 'user'
  /** Everything this account may open, managed at auth.hozza.dev. */
  roles: string[]
  /** Whether this account may use hozza-cloud at all (`cloud` or `admin`). */
  cloudAccess: boolean
  quotaBytes: number
  usedBytes: number
}

/**
 * The signed-in user's profile, fetched once per page load and shared.
 *
 * `useSupabaseUser()` knows the identity but not the role — that lives in the
 * database, so anything that depends on it (the admin area, the quota bar) has
 * to ask. useState keeps it to one request no matter how many callers there
 * are, and lets the value survive client-side navigation.
 */
export function useProfile() {
  const profile = useState<Profile | null>('profile', () => null)
  const pending = useState<Promise<Profile | null> | null>('profile-req', () => null)

  async function load(): Promise<Profile | null> {
    if (profile.value) return profile.value
    // Concurrent callers during the same tick share one in-flight request.
    if (pending.value) return pending.value

    /*
     * Forward the incoming cookie during SSR.
     *
     * A bare $fetch on the server issues an internal request carrying none of
     * the caller's headers, so the Supabase session is absent and /api/me
     * answers 401. That is how a hard reload of /admin produced a 404: the
     * middleware saw no profile, concluded "not an admin", and threw — for an
     * actual admin. Same reason useIcons() does this.
     */
    const headers = import.meta.server ? useRequestHeaders(['cookie']) : undefined

    const req = $fetch<Profile>('/api/me', { headers })
      .then((p) => {
        profile.value = p
        return p
      })
      .catch(() => null)
      .finally(() => {
        pending.value = null
      })

    pending.value = req
    return req
  }

  const isAdmin = computed(() => profile.value?.role === 'admin')

  /**
   * Re-reads the profile, keeping the old value on screen while it happens.
   *
   * Clearing it first made every consumer unmount for the length of the
   * request: during a batch of uploads the storage meter and the admin button
   * blinked out and back on each one, because `isAdmin` was briefly false and
   * the meter had no quota to draw.
   *
   * Stale for a moment beats absent for a moment. A failure keeps the old
   * value too, since a lost refresh is not news about the account.
   */
  async function refresh() {
    try {
      const fresh = await $fetch<Profile>('/api/me', {
        headers: import.meta.server ? useRequestHeaders(['cookie']) : undefined,
      })
      profile.value = fresh
      return fresh
    } catch {
      return profile.value
    }
  }

  return { profile, load, refresh, isAdmin }
}
