/**
 * Campaign invite codes: H4E-XXXXX-XXXXX.
 *
 * Ten characters drawn with the browser's cryptographic random source from a 32-character alphabet (no 0/O/1/I), so
 * a code cannot be guessed. 256 is a multiple of 32, so `byte & 31` picks every character equally often. The server's
 * join route (packages/server/src/services/campaignJoin.ts) accepts only this format and refuses the old
 * four-character codes; a campaign still showing one gets a new code the next time its owner opens it.
 */

export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_CHAR = '[A-HJ-NP-Z2-9]';
export const STRONG_INVITE_CODE_RE = new RegExp(`^H4E-${CODE_CHAR}{5}-${CODE_CHAR}{5}$`);
export const RETIRED_INVITE_CODE_RE = new RegExp(`^H4E-${CODE_CHAR}{4}$`);
const LOOSE_STRONG_RE = new RegExp(`^(?:H4E-?)?(${CODE_CHAR}{5})-?(${CODE_CHAR}{5})$`);
/** Room for a pasted code with spaces around it; the canonical form is 15 characters. */
export const INVITE_CODE_INPUT_MAX = 24;
export const INVITE_CODE_PLACEHOLDER = 'H4E-XXXXX-XXXXX';

export function generateInviteCode(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  const bytes = random(new Uint8Array(10));
  let chars = '';
  for (let i = 0; i < 10; i++) chars += INVITE_CODE_ALPHABET[bytes[i] & 31];
  return `H4E-${chars.slice(0, 5)}-${chars.slice(5)}`;
}

/** True for a code in the current format. */
export function isStrongInviteCode(code: unknown): code is string {
  return typeof code === 'string' && STRONG_INVITE_CODE_RE.test(code);
}

/** The campaign's stored code needs replacing (missing, the old short format, or anything else not current). */
export function needsStrongInviteCode(code: unknown): boolean {
  return !isStrongInviteCode(code);
}

export function isRetiredInviteCode(code: unknown): boolean {
  return typeof code === 'string' && RETIRED_INVITE_CODE_RE.test(code);
}

/** Trim, upper-case, drop spaces; a ten-character code typed without its prefix or dashes is put back in shape.
 *  Mirrors the server's normalizeInviteCode. */
export function normalizeInviteCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.trim().toUpperCase().replace(/\s+/g, '');
  const m = LOOSE_STRONG_RE.exec(s);
  return m ? `H4E-${m[1]}-${m[2]}` : s;
}
