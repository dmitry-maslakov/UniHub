import type { ContentHash, Json, MediaType, PluginName } from '@app/kernel';
import type {
  CourseFileDto,
  CourseItemDto,
  VisibleContentDto,
  VisibleItemDto,
} from '../../catalog/contracts.js';
import type {
  ContainedMember,
  RecordMatch,
  Snippet,
  TextHit,
  TextInfo,
} from '../../processing/contracts.js';
import { slugsOf, type GroupedCourse, type Via } from './grouping.js';

// What a user reads, through REST and MCP alike: catalog's records without
// what only the hub needs (tiers, content hashes, text hashes).

// a top item of a course: a source's course, by the space and key the
// hub knows it by
export interface SourceCourseView {
  space: string;
  key: string;
  title: string;
  url: string | null;
  year: number | null;
  connector: string | null;
  via: Via;
}

export interface CourseView {
  slug: string;
  name: string;
  // the connectors its source courses come from, each once
  sources: string[];
  sourceCourses: SourceCourseView[];
  // not shown among the user's courses: they hid it. Read as any other
  hidden: boolean;
}

export interface ItemView {
  id: string;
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

// a page of a file that matched, by its best fragment
export interface SearchPageView {
  page: number;
  processor: PluginName;
  snippet: Snippet;
}

// A file whose text or name matched, or a member of an archive the file is
// by its text or its path, its best pages first
export interface FileResultView {
  type: 'file' | 'member';
  fileId: string;
  name: string;
  path: string;
  // the member's path in the file, null for the file itself
  member: string | null;
  // the course's slug, and its name
  course: string;
  courseName: string;
  pages: SearchPageView[];
  // the file's name, or the member's path, where the words matched; null
  // when only the text did
  matchedName: Snippet | null;
  // the other files the user reads that hold the same content, themselves:
  // not those that hold it as a member
  sameContentIn: string[];
}

// a post whose text matched, by its best fragment
export interface PostResultView {
  type: 'post';
  itemId: string;
  // the item's own type, as its connector names it
  itemType: string;
  title: string;
  url: string | null;
  publishedAt: Date | null;
  // the course's slug, and its name
  course: string;
  courseName: string;
  snippet: Snippet;
}

export type SearchResultView = FileResultView | PostResultView;

export interface SearchView {
  results: SearchResultView[];
}

export const courseView = ({
  slug,
  name,
  sources,
  tops,
  hidden,
}: GroupedCourse): CourseView => ({
  slug,
  name,
  sources,
  hidden,
  sourceCourses: tops.map(
    ({ space, key, title, url, year, connectorId, via }) => ({
      space,
      key,
      title,
      url,
      year,
      connector: connectorId,
      via,
    }),
  ),
});

export const itemView = ({
  id,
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

// a file that holds a content, or holds it as a member
export interface Place extends VisibleContentDto {
  member: string | null;
}

// Where a user finds each content: the files that hold it, then the members
// that do in the files holding their containers, each in catalog's order
// (by folder and name) and a file's members in their tree's
export function placesOf(
  files: readonly VisibleContentDto[],
  contained: readonly ContainedMember[],
) {
  const inside = Map.groupBy(contained, ({ container }) => container);
  const members = files.flatMap((file) =>
    (inside.get(file.hash) ?? []).map(({ path, hash }) => ({
      ...file,
      hash,
      member: path,
    })),
  );
  return Map.groupBy<ContentHash, Place>(
    [...files.map((file) => ({ ...file, member: null })), ...members],
    ({ hash }) => hash,
  );
}

// What a user may find: the contents' places (placesOf), the files and the
// posts the courses they read show, and those courses, as they see them
export interface Findable {
  places: ReadonlyMap<ContentHash, Place[]>;
  files: readonly VisibleContentDto[];
  posts: readonly VisibleItemDto[];
  courses: readonly GroupedCourse[];
}

// What search found, in its order: of a content, the file or member whose
// name matched (one holding it still, in a course the user reads), else the
// first of its places by its text, with its pages and the other files
// holding it themselves; of a post's hash, the post, if the user reads it
export function searchResults(
  hits: readonly TextHit[],
  { places, files, posts, courses }: Findable,
): SearchResultView[] {
  const slugs = slugsOf(courses);
  const names = new Map(courses.map(({ slug, name }) => [slug, name]));
  // the course a record shows in, as the user sees it
  const shownIn = (rootId: string) => {
    const course = slugs.get(rootId)!;
    return { course, courseName: names.get(course)! };
  };
  const holding = Map.groupBy<string, VisibleContentDto>(
    files,
    ({ hash }) => hash,
  );
  const postsById = new Map(posts.map((post) => [post.itemId, post]));
  // the place a name names: the file, if it holds the content found, or the
  // member at that path in the first file holding the archive
  const named = (
    hash: ContentHash,
    { kind, record, member }: RecordMatch,
  ): Place | undefined => {
    if (kind === 'file')
      return places
        .get(hash)
        ?.find((place) => place.fileId === record && place.member === null);
    const archive = kind === 'tree' ? holding.get(record)?.[0] : undefined;
    return archive && { ...archive, hash, member };
  };
  return hits.flatMap(({ hash, pages, records }) => {
    const name = records
      .map((match) => ({ match, place: named(hash, match) }))
      .find(({ place }) => place);
    const place = name?.place ?? (pages.length ? places.get(hash)?.[0] : null);
    const found: SearchResultView[] = place
      ? [
          {
            type: place.member === null ? 'file' : 'member',
            fileId: place.fileId,
            name: place.name,
            path: place.path,
            member: place.member,
            ...shownIn(place.rootId),
            pages: pages.map(({ page, processor, snippet }) => ({
              page,
              processor,
              snippet,
            })),
            matchedName: name?.match.snippet ?? null,
            sameContentIn: (places.get(hash) ?? [])
              .filter(
                ({ fileId, member }) =>
                  member === null && fileId !== place.fileId,
              )
              .map(({ fileId }) => fileId),
          },
        ]
      : [];
    for (const { kind, record, snippet } of records) {
      const post = postsById.get(record);
      if (kind !== 'post' || !post) continue;
      const { rootId, itemId, type, title, url, publishedAt } = post;
      found.push({
        type: 'post',
        itemId,
        itemType: type,
        title,
        url,
        publishedAt,
        ...shownIn(rootId),
        snippet,
      });
    }
    return found;
  });
}
