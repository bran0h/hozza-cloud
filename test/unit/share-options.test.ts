import { describe, expect, it } from 'vitest'
import { emptyShareOptions, toSharePayload } from '~/utils/shareOptions'

/**
 * Both the share dialog and the new-folder dialog build a share body from this
 * helper. If they encoded expiry or password independently they would drift,
 * and the difference would only show up as a link that silently never expires.
 */
describe('toSharePayload', () => {
  it('defaults to a read-only link with no expiry and no password', () => {
    expect(toSharePayload(emptyShareOptions())).toEqual({
      permission: 'read',
      expiresAt: null,
      password: null,
    })
  })

  it('sends null expiry when the checkbox is off, even if a date is set', () => {
    const o = {
      ...emptyShareOptions(),
      useExpiry: false,
      expiresAt: Date.parse('2030-01-01T00:00:00Z'),
    }
    expect(toSharePayload(o).expiresAt).toBeNull()
  })

  it('encodes the expiry as ISO when enabled', () => {
    const o = {
      ...emptyShareOptions(),
      useExpiry: true,
      expiresAt: Date.parse('2030-01-01T12:00:00Z'),
    }
    expect(toSharePayload(o).expiresAt).toBe('2030-01-01T12:00:00.000Z')
  })

  it('sends null password when the checkbox is off, even if one was typed', () => {
    const o = { ...emptyShareOptions(), usePassword: false, password: 'left-over' }
    expect(toSharePayload(o).password).toBeNull()
  })

  it('sends null rather than an empty string when the box is ticked but blank', () => {
    // Blank means "keep whatever is set"; an empty string would clear it.
    const o = { ...emptyShareOptions(), usePassword: true, password: '' }
    expect(toSharePayload(o).password).toBeNull()
  })

  it('passes the permission through', () => {
    expect(toSharePayload({ ...emptyShareOptions(), permission: 'upload' }).permission).toBe(
      'upload',
    )
  })
})
