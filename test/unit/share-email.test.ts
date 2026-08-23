import { describe, expect, it } from 'vitest'
import { folderSharedEmail } from '~~/server/emails/folderShared'

const base = {
  folderName: 'Holiday photos',
  sharedByName: 'Ada Lovelace',
  sharedByEmail: 'ada@example.com',
  url: 'https://cloud.example.com/drive/abc',
  canUpload: false,
}

describe('folderSharedEmail', () => {
  it('names the sender and the folder in the subject', () => {
    expect(folderSharedEmail(base).subject).toBe('Ada Lovelace shared "Holiday photos" with you')
  })

  it('falls back to the sender address when there is no display name', () => {
    const { subject } = folderSharedEmail({ ...base, sharedByName: '' })
    expect(subject).toContain('ada@example.com')
  })

  it('states read-only access plainly', () => {
    expect(folderSharedEmail(base).html).toContain('You can view and download')
  })

  it('says so when uploads are allowed', () => {
    expect(folderSharedEmail({ ...base, canUpload: true }).html).toContain('add files')
  })

  it('mentions an expiry only when there is one', () => {
    expect(folderSharedEmail(base).html).not.toContain('Access ends')
    const dated = folderSharedEmail({ ...base, expiresAt: '2027-03-04T00:00:00Z' })
    expect(dated.html).toContain('Access ends on 4 March 2027')
  })

  it('escapes a folder name that contains markup', () => {
    /*
     * Folder names are user input and this lands in someone else's inbox.
     * Interpolating one unescaped would put the sharer's markup in there.
     */
    const evil = folderSharedEmail({ ...base, folderName: '<img src=x onerror=alert(1)>' })
    expect(evil.html).not.toContain('<img src=x')
    expect(evil.html).toContain('&lt;img src=x')
  })

  it('escapes the sender name too', () => {
    const evil = folderSharedEmail({ ...base, sharedByName: '<b>spoof</b>' })
    expect(evil.html).not.toContain('<b>spoof</b>')
  })

  it('includes the link both as a button and as plain text', () => {
    // Some clients strip or mangle buttons; the raw URL has to be there too.
    const { html } = folderSharedEmail(base)
    expect(html.split(base.url).length - 1).toBeGreaterThanOrEqual(2)
  })

  it('carries a preheader so the inbox preview is not markup', () => {
    expect(folderSharedEmail(base).html).toMatch(/display:none[^>]*>\s*Ada Lovelace shared/)
  })

  it('produces balanced table markup', () => {
    const { html } = folderSharedEmail(base)
    for (const tag of ['table', 'tr', 'td']) {
      const open = (html.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length
      const close = (html.match(new RegExp(`</${tag}>`, 'g')) || []).length
      expect(open, `${tag} tags`).toBe(close)
    }
  })
})
