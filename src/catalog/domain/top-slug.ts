import { createHash } from 'node:crypto';

// RFC 4648's base32 alphabet, lower case: what a slug may hold
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

const base32 = (bytes: Uint8Array) => {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
};

export const TOP_SLUG_PREFIX = 't~';

// A top item no course links is read as a course of its own, by a slug of
// its (space, key): the same whenever it's synced again, and never an
// admin's (they have no ~)
export const topSlug = (space: string, key: string) =>
  `${TOP_SLUG_PREFIX}${base32(createHash('sha256').update(`${space}\0${key}`).digest()).slice(0, 16)}`;

// the first bytes of the hash a slug was made of (16 letters, 80 bits, no
// padding), in hex, so a database finds the item by its own sha256 of
// (space, key); null for what no topSlug gives
export const topSlugDigest = (slug: string): string | null => {
  if (!slug.startsWith(TOP_SLUG_PREFIX)) return null;
  const letters = slug.slice(TOP_SLUG_PREFIX.length);
  if (letters.length !== 16) return null;
  let bits = 0n;
  for (const letter of letters) {
    const value = ALPHABET.indexOf(letter);
    if (value < 0) return null;
    bits = (bits << 5n) | BigInt(value);
  }
  return bits.toString(16).padStart(20, '0');
};
