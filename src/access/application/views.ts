import type { Json, MediaType } from '@app/kernel';
import type { CourseFileDto, CourseItemDto } from '../../catalog/contracts.js';
import type { TextInfo } from '../../processing/contracts.js';
import type { CourseMode } from '../../connections/contracts.js';
import type { GroupedCourse, PlacedBy, Via } from './grouping.js';
import type { SuggestedHost } from './suggestions.js';

// What a user reads, through REST and MCP alike: catalog's records without
// what only the hub needs (tiers, content hashes, text hashes).

// a top item of a course: a source's course, by the space and key the
// hub knows it by
export interface SourceCourseView {
  // the top item's own id, what an owner's writes to it name
  id: string;
  space: string;
  key: string;
  title: string;
  url: string | null;
  year: number | null;
  connector: string | null;
  via: Via;
  // who put it in this course (README, Course placement): an admin, or
  // you; null for a course of its own
  placedBy: PlacedBy | null;
  // you placed it elsewhere, and an admin's link keeps it here
  overridden: boolean;
}

export interface CourseView {
  slug: string;
  name: string;
  // the connectors its source courses come from, each once
  sources: string[];
  sourceCourses: SourceCourseView[];
  // where the user finds it (README, Course modes), what it would be with
  // nothing set, and whether anything is
  mode: CourseMode;
  defaultMode: CourseMode;
  modeSet: boolean;
  // set to the background: the old clients' hidden. Read as any other
  hidden: boolean;
}

// one course, with the course on My courses it may be placed in
export interface CourseDetailsView extends CourseView {
  suggestedInto: SuggestedHost | null;
}

export interface ItemView {
  id: string;
  // the top item it is under (a source course's id)
  sourceCourseId: string;
  // the item it is under, null right under its course
  parentId: string | null;
  type: string;
  title: string;
  url: string | null;
  publishedAt: Date | null;
  // when its source last changed it, as the source dates it
  changedAt: Date | null;
  meta: Json | null;
  attrs: Json | null;
  // GET /api/items/{id}/text has its text
  hasText: boolean;
}

export interface FileView {
  id: string;
  // the top item it is under (a source course's id)
  sourceCourseId: string;
  // the item it is under (a post, a folder), null right under its course
  parentId: string | null;
  type: string;
  name: string;
  // the titles of the items between its course and it, '' for none
  path: string;
  url: string | null;
  size: number | null;
  mime: MediaType | null;
  // when its source last changed it, as the source dates it; null when it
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
  tops,
  mode,
  defaultMode,
  modeSet,
  hidden,
}: GroupedCourse): CourseView => ({
  slug,
  name,
  sources,
  mode,
  defaultMode,
  modeSet,
  hidden,
  sourceCourses: tops.map(
    ({
      itemId,
      space,
      key,
      title,
      url,
      year,
      connectorId,
      via,
      placedBy,
      overridden,
    }) => ({
      id: itemId,
      space,
      key,
      title,
      url,
      year,
      connector: connectorId,
      via,
      placedBy,
      overridden,
    }),
  ),
});

export const itemView = ({
  id,
  rootId,
  parentId,
  type,
  title,
  url,
  publishedAt,
  sourceUpdatedAt,
  meta,
  attrs,
  textHash,
}: CourseItemDto): ItemView => ({
  id,
  sourceCourseId: rootId,
  parentId,
  type,
  title,
  url,
  publishedAt,
  changedAt: sourceUpdatedAt,
  meta,
  attrs,
  hasText: textHash !== null,
});

export const fileView = ({
  id,
  rootId,
  parentId,
  type,
  name,
  path,
  url,
  size,
  mime,
  sourceUpdatedAt,
  contentHash,
}: CourseFileDto): FileView => ({
  id,
  sourceCourseId: rootId,
  parentId,
  type,
  name,
  path,
  url,
  size,
  mime,
  changedAt: sourceUpdatedAt,
  hasContent: contentHash !== null,
});
