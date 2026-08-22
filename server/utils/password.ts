import { randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(_scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>

const KEY_LEN = 64

/**
 * scrypt from node:crypto rather than argon2 — argon2 needs a native build,
 * which is a poor trade for share-link passwords. scrypt is memory-hard and in
 * the standard library.
 *
 * Format: `scrypt$<salt hex>$<hash hex>`, so the algorithm is recorded with the
 * hash and can be migrated later without guessing.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, KEY_LEN)
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split('$')
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false

  const expected = Buffer.from(hashHex, 'hex')
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length)
  // Constant-time: a plain === leaks how much of the hash matched.
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}
