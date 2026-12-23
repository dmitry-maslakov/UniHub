import type { Json } from '@app/kernel';
import { InvalidItemError } from './errors.js';

// An item as a run sends it (connectors-v3.md, §6; hub.proto's Item, as a
// transport reads it): its key in the connector's keys, its parent's key,
// what it is, and what may depend on who looks. contentId names its bytes;
// an item without one has none to download (a closed file, a post). mime is
// of its bytes, or of its text for one without bytes.
export interface ItemInput {
  key: string;
  parent?: string;
  type: string;
  title?: string;
  url?: string;
  mime?: string;
  size?: number;
  publishedAt?: Date;
  updatedAt?: Date;
  meta?: Json;
  attrs?: Json;
  text?: string;
  contentId?: string;
}

// one Upsert, written in one transaction
export const MAX_BATCH = 500;
const MAX_KEY = 2048;
const MAX_TYPE = 64;
const MAX_TEXT = 1024 * 1024;

const issuesOf = (item: ItemInput, i: number) => {
  const at = item.key ? item.key : `#${i}`;
  const issues: string[] = [];
  if (!item.key) issues.push(`#${i}: a key`);
  if (item.key.length > MAX_KEY)
    issues.push(`${at}: a key of at most ${MAX_KEY} characters`);
  if (!item.type || item.type.length > MAX_TYPE)
    issues.push(`${at}: a type of 1 to ${MAX_TYPE} characters`);
  if (item.parent !== undefined && !item.parent)
    issues.push(`${at}: a parent's key, or none`);
  if (item.parent === item.key) issues.push(`${at}: its own parent`);
  if (item.contentId !== undefined && !item.contentId)
    issues.push(`${at}: a content id, or none`);
  if ((item.contentId?.length ?? 0) > MAX_KEY)
    issues.push(`${at}: a content id of at most ${MAX_KEY} characters`);
  if (
    item.size !== undefined &&
    !(Number.isSafeInteger(item.size) && item.size >= 0)
  )
    issues.push(`${at}: a size of whole bytes`);
  if ((item.text?.length ?? 0) > MAX_TEXT)
    issues.push(`${at}: a text of at most ${MAX_TEXT} characters`);
  for (const [name, date] of [
    ['publishedAt', item.publishedAt],
    ['updatedAt', item.updatedAt],
  ] as const)
    if (date && Number.isNaN(date.getTime()))
      issues.push(`${at}: ${name} a date`);
  return issues;
};

// A batch as the contract has it: at most MAX_BATCH items, each key once,
// each item well-formed. Throws InvalidItemError naming every issue
export function checkBatch(items: readonly ItemInput[]) {
  const issues: string[] = [];
  if (items.length > MAX_BATCH)
    issues.push(`at most ${MAX_BATCH} items at a time`);
  const keys = new Set<string>();
  items.forEach((item, i) => {
    issues.push(...issuesOf(item, i));
    if (keys.has(item.key)) issues.push(`${item.key}: sent twice`);
    keys.add(item.key);
  });
  if (issues.length) throw new InvalidItemError(issues);
}

// where a link is in its connection's tree
export interface Place {
  itemId: string;
  type: string;
  rootId: string | null;
}

// The root of a link: the item of the manifest's top type it is, or is
// under (a course's own link is rooted at the course)
export function rootOf(
  item: { itemId: string; type: string },
  parent: Place | null,
  topType: string,
): string | null {
  if (item.type === topType) return item.itemId;
  if (!parent) return null;
  return parent.type === topType ? parent.itemId : parent.rootId;
}
