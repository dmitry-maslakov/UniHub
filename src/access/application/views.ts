import type { Json, MediaType, PortalId } from '@app/kernel';
import type { FileDto, ViewedItemDto } from '../../catalog/contracts.js';
import type { TextInfo } from '../../processing/contracts.js';
import type { GroupedCourse, Via } from './grouping.js';

// What a user reads, through REST and MCP alike: catalog's records without
// what only the hub needs (portal ids, removal, content hashes).

export interface PortalCourseView {
  portal: PortalId;
  externalId: string;
  name: string;
  url: string | null;
  year: number | null;
  via: Via;
}

export interface CourseView {
  slug: string;
  name: string;
  sources: PortalId[];
  portalCourses: PortalCourseView[];
  // not shown among the user's courses: they hid it, or it's a public
  // portal's they didn't pick. Read as any other
  hidden: boolean;
}

export interface ItemView {
  id: string;
  portal: PortalId;
  kind: string;
  title: string | null;
  url: string | null;
  publishedAt: Date | null;
  // null till the user's view opens the post (locked for their account,
  // or before its hold), as a file's content is
  raw: Json | null;
}

export interface FileView {
  id: string;
  portal: PortalId;
  // the post it came with, if any
  itemId: string | null;
  name: string;
  path: string;
  url: string | null;
  size: number | null;
  mime: MediaType | null;
  // when its portal last changed it, as the portal dates it; null when it
  // gives no date. Never when the hub read it
  changedAt: Date | null;
  hasContent: boolean;
}

// the file and what processors made of it, without the text
export interface FileDetailsView extends FileView {
  texts: TextInfo[];
}

export const courseView = ({
  slug,
  name,
  sources,
  portalCourses,
  hidden,
}: GroupedCourse): CourseView => ({
  slug,
  name,
  sources,
  hidden,
  portalCourses: portalCourses.map(
    ({ portal, externalId, name, url, year, via }) => ({
      portal,
      externalId,
      name,
      url,
      year,
      via,
    }),
  ),
});

export const itemView = ({
  id,
  portal,
  kind,
  title,
  url,
  publishedAt,
  raw,
}: ViewedItemDto): ItemView => ({
  id,
  portal,
  kind,
  title,
  url,
  publishedAt,
  raw,
});

export const fileView = ({
  id,
  portal,
  itemId,
  name,
  path,
  url,
  size,
  mime,
  sourceUpdatedAt,
  contentHash,
}: FileDto): FileView => ({
  id,
  portal,
  itemId,
  name,
  path,
  url,
  size,
  mime,
  changedAt: sourceUpdatedAt,
  hasContent: contentHash !== null,
});
