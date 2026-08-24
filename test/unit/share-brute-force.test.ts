import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A 400ms floor slows a guess; it does not stop one. Unlimited slow attempts
 * still walk an eight-character password eventually, so the gate has to stop
 * answering.
 */
const src = readFileSync(
  resolve(__dirname, '../../server/api/share/[token]/verify.post.ts'),
  'utf8',
)
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

describe('the share password gate', () => {
  it('counts recent failures and refuses once there are too many', () => {
    expect(code).toMatch(/share\.password\.fail/)
    expect(code).toMatch(/statusCode: 429/)
  })

  it('counts them per share, within a window', () => {
    // Not "ever": a link that failed ten times last year must still open.
    expect(code).toMatch(/\.eq\('subject_id', share\.id\)/)
    expect(code).toMatch(/\.gte\('created_at', since\)/)
  })

  it('keeps the timing floor on the refusal too', () => {
    /*
     * A 429 that returns instantly while a wrong password takes 400ms tells an
     * attacker which links they have already tripped — and by extension which
     * links exist.
     */
    const guard = code.slice(code.indexOf('MAX_FAILURES) {'))
    expect(guard.slice(0, guard.indexOf('}'))).toMatch(/await settle\(\)/)
  })

  it('does not let a stranger lock a link they cannot name', () => {
    // A wrong token is not an attempt against any particular share, so it is
    // not counted against one.
    expect(code).toMatch(/if \(share\) \{\s*await audit\(event, 'share\.password\.fail'/)
  })

  it('still says nothing about why a failure failed', () => {
    // One message for a bad password, a bad token, a revoked link and an
    // expired one — the existing property, which the new branch must not break.
    const messages = [...code.matchAll(/message: ['`]([^'`]+)/g)].map((m) => m[1])
    expect(messages).toContain('Incorrect password')
    expect(messages.filter((m) => /revoked|expired|no such|unknown/i.test(m ?? ''))).toEqual([])
  })
})
