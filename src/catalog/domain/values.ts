import { createHash } from 'node:crypto';
import { z } from 'zod';

// Values a user types in, checked once where they come in (zod brands,
// like the kernel's).

// A top item (a source's course) is read as a course of its own
// (connectors-v3.md, §3), by a slug made of its space and key: t~ and 16
// letters of base32 of their sha256. It stays the same while the item
// does, whatever runs come and go
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const TOP_LETTERS = 16;

export function topSlug(space: string, key: string) {
  const bytes = createHash('sha256').update(`${space}\0${key}`).digest();
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < TOP_LETTERS) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length === TOP_LETTERS) break;
  }
  return `t~${out}` as CourseSlug;
}

// what a reader names a course by: its top item's slug
export const CourseSlug = z
  .string()
  .regex(/^t~[a-z2-7]{16}$/, "a course's slug")
  .brand<'CourseSlug'>();
export type CourseSlug = z.output<typeof CourseSlug>;

// the year an academic year starts in: 2026 is 2026/27
export const AcademicYear = z
  .number()
  .int()
  .min(1901)
  .max(2999)
  .brand<'AcademicYear'>();
export type AcademicYear = z.output<typeof AcademicYear>;
