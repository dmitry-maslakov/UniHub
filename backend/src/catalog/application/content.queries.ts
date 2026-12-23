import type { ContentHash, MediaType } from '@app/kernel';

// What processing and search read of catalog, by sha256: bytes and texts
// are processed and indexed once, whoever's links name them
// (connectors-v3.md, §4).

// a name a link gives bytes it holds, and their type as it says
export interface ContentNameDto {
  name: string;
  mime: MediaType | null;
}

export interface LinkedContentDto {
  hash: ContentHash;
  // as ContentReads.names() gives them
  names: ContentNameDto[];
}

export interface LinkedTextDto {
  hash: ContentHash;
  // as ContentReads.textNames() gives them
  names: string[];
}

// What a search found, as a reader reads it: a link of theirs whose bytes
// or text are one of the hashes found, with the item it is of and the
// course it is under (its top item, a course of its own)
export interface FindingDto {
  linkId: string;
  itemId: string;
  type: string;
  title: string;
  url: string | null;
  publishedAt: Date | null;
  contentHash: ContentHash | null;
  textHash: ContentHash | null;
  // the top item it is under, null for none
  rootId: string | null;
  // null for a link under no top item
  course: { slug: string; name: string } | null;
}
