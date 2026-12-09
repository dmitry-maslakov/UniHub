import { createHash } from 'node:crypto';
import stringify from 'fast-json-stable-stringify';

// The hash of what a record is, whatever order its keys came in
export const stableHash = (value: unknown): string =>
  createHash('sha256').update(stringify(value)).digest('hex');

export interface ContentStamp {
  // where the bytes are, the source's address included
  url: string;
  // what the source calls this version of them, best first: its own version,
  // an etag, a last-modified time
  version?: string;
  etag?: string;
  lastModified?: Date | string;
  size?: number;
}

// An etag with no weak mark and no quotes: the same bytes whichever way a
// server writes it
const cleanEtag = (etag: string) =>
  etag.replace(/^W\//, '').replace(/^"|"$/g, '');

// The content id of bytes at an address, for a source with no hash of its
// own: the address, and a stamp that changes when the bytes do. The address
// is without its fragment, which no server sees. Throws without a stamp: a
// size alone would call two files of one length the same
export function contentIdOf(stamp: ContentStamp): string {
  const url = stamp.url.split('#')[0];
  if (!url) throw new Error('a content id needs an address');
  let version: string | undefined;
  if (stamp.version) version = stamp.version;
  else if (stamp.etag) version = cleanEtag(stamp.etag);
  else if (stamp.lastModified !== undefined) {
    const at = new Date(stamp.lastModified);
    if (Number.isNaN(at.getTime())) {
      throw new Error(`not a date: ${String(stamp.lastModified)}`);
    }
    version = at.toISOString();
  }
  if (!version) {
    throw new Error(`no version, etag or last-modified for ${url}`);
  }
  return stamp.size === undefined
    ? `${url}@${version}`
    : `${url}@${version}:${stamp.size}`;
}
