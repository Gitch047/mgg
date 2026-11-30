// Server-only helper for outside-invite claim links. Import this from API
// routes and server helpers only — the raw token must never reach a bundle.
// The database keeps a SHA-256 hash; only the invitation URL carries the raw
// 192-bit (24-byte) URL-safe value.
import { createHash, randomBytes } from 'crypto';

export const INVITE_TOKEN_DAYS = 14;

/** A fresh, URL-safe claim token for one invitation link. */
export function newInviteToken(): string {
  return randomBytes(24).toString('base64url');
}

/** The only form of the token that is safe to store or look up. */
export function hashInviteToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/** Use the share's own expiry when set; otherwise give the guest two weeks. */
export function defaultInviteTokenExpiry(grantExpiry: Date | null): Date {
  return grantExpiry ?? new Date(Date.now() + INVITE_TOKEN_DAYS * 24 * 60 * 60 * 1000);
}
