export interface Profile {
  id: string
  email: string
  fullName?: string | null
  avatarUrl?: string | null
  role: 'admin' | 'user'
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

    const req = $fetch<Profile>('/api/me')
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

  return { profile, load, isAdmin }
}
