/**
 * Rejects if a promise has not settled in time.
 *
 * Supabase's auth service can stop responding entirely rather than returning an
 * error — during one outage `/auth/v1/token` simply never answered. supabase-js
 * has no request timeout of its own, so a sign-in click would spin forever with
 * nothing on screen to explain why.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)),
      ms,
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/** Long enough for a slow connection, short enough to not read as a hang. */
export const AUTH_TIMEOUT_MS = 12_000

export const AUTH_UNAVAILABLE =
  'Sign-in is not responding right now. This is usually the authentication service rather than your details — try again in a few minutes.'
