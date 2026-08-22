/**
 * Persisted in a cookie rather than localStorage so the server renders the same
 * theme the client will settle on — otherwise every cold load flashes light.
 */
export function useThemeMode() {
  return useCookie<'light' | 'dark'>('color-mode', {
    default: () => 'light',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 365,
  })
}
