import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'

const BCRYPT_ROUNDS = 12

export function hashPassword(password) {
  return bcrypt.hash(String(password), BCRYPT_ROUNDS)
}

export function verifyPassword(password, hash) {
  return bcrypt.compare(String(password), String(hash || ''))
}

export function newSessionToken() {
  return randomBytes(32).toString('base64url')
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex')
}

export function newInviteCode() {
  // Easy to type, unambiguous charset.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = ''
  const bytes = randomBytes(10)
  for (let i = 0; i < 10; i++) out += alphabet[bytes[i] % alphabet.length]
  return `${out.slice(0, 5)}-${out.slice(5)}`
}
