import { createHash } from 'node:crypto';
import { z } from 'zod';
import { StoredText } from '@app/kernel';

// Values an admin types in, checked once where they come in (zod brands,
// like the kernel's): a command that takes a Slug can't be handed any string.

// what people type and folder names: lower case, digits, single dashes
export const Slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lower case, digits and dashes')
  .brand<'Slug'>();
export type Slug = z.output<typeof Slug>;

// A top item (a source's course) no course links is read as a course of
// its own (connectors-v3.md, §3), by a slug made of its space and key: t~
// and 16 letters of base32 of their sha256. It stays the same while the
// item does, whatever runs come and go, and no admin's slug is one (they
// have no ~)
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

// what a reader names a course by: an admin's course's slug, or a top
// item's of its own
export const CourseSlug = z
  .string()
  .regex(/^(?:[a-z0-9]+(?:-[a-z0-9]+)*|t~[a-z2-7]{16})$/, "a course's slug")
  .brand<'CourseSlug'>();
export type CourseSlug = z.output<typeof CourseSlug>;

// A top item as the hub names it apart from any connection: its
// connector's space and the key the connector gave it. The hub reads no
// meaning into either
export const TopItemKey = z.object({
  space: StoredText.min(1).max(256),
  key: StoredText.min(1).max(2048),
});
export type TopItemKey = z.output<typeof TopItemKey>;

// a course's name as people read it, never blank
export const CourseName = StoredText.trim().min(1).brand<'CourseName'>();
export type CourseName = z.output<typeof CourseName>;

// the year an academic year starts in: 2026 is 2026/27
export const AcademicYear = z
  .number()
  .int()
  .min(1901)
  .max(2999)
  .brand<'AcademicYear'>();
export type AcademicYear = z.output<typeof AcademicYear>;
