// Password hashing for MGG Drive — Version 6.
//
// Passwords are NEVER stored in plain text. Each password is hashed with
// scrypt (Node's built-in crypto — no extra dependency), using a fresh random
// salt per account. The stored string looks like:
//
//   scrypt:<salt-hex>:<hash-hex>
//
// Verification re-derives the hash from the candidate password + the stored
// salt and compares in constant time (timingSafeEqual), so a wrong password
// leaks nothing about how close it was.
import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

const KEY_LENGTH = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, KEY_LENGTH).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split(':');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = scryptSync(password, salt, KEY_LENGTH);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}
