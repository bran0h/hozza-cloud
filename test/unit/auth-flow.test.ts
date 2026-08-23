import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')

describe('auth flow', () => {
  const login = read('app/pages/login.vue')
  const layout = read('app/layouts/default.vue')

  it('forces the Google account chooser', () => {
    /*
     * Supabase's signOut clears our session, not Google's. Without this,
     * Google reuses its own session and returns instantly to the account you
     * just signed out of, with no chance to pick another.
     */
    expect(login).toMatch(/prompt:\s*'select_account'/)
  })

  it('does not ask for consent again, only for the account', () => {
    // 'consent' would re-prompt for permissions that were already granted.
    expect(login).not.toMatch(/prompt:\s*'consent'/)
  })

  it('signs out of this browser only', () => {
    // The default scope revokes every session the account holds anywhere,
    // which is not what a Sign out button in one tab should do to your phone.
    expect(layout).toMatch(/signOut\(\{\s*scope:\s*'local'\s*\}\)/)
  })

  it('leaves via a full reload so no previous-account state survives', () => {
    // A client-side navigation keeps useState and useFetch payloads in memory.
    expect(layout).toContain('window.location.href')
  })

  it('still signs out when the revoke request fails', () => {
    expect(layout).toMatch(/catch\s*\{/)
    expect(layout).toMatch(/finally\s*\{/)
  })
})
