import type { ContentHash, PluginName } from '@app/kernel';
import type { FindingDto } from '../../catalog/contracts.js';
import type {
  ContainedMember,
  Snippet,
  TextHit,
} from '../../processing/contracts.js';

// What a search answers, through REST and MCP alike: the index finds hashes
// (connectors-v3.md, §4), and each is shown as the reader's own links show
// it, never by another reader's names.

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
  // the item, as the reader's links show it
  itemId: string;
  name: string;
  // the member's path in the file, null for the file itself
  member: string | null;
  // the course's slug, and its name; null for an item under no top item
  course: string | null;
  courseName: string | null;
  pages: SearchPageView[];
  // the file's name, or the member's path, where the words matched; null
  // when only its text did
  matchedName: Snippet | null;
  // the other items the reader reads that hold the same bytes themselves:
  // not those that hold them as a member
  sameContentIn: string[];
}

// an item whose text matched (a post, a page), by its best fragment
export interface PostResultView {
  type: 'post';
  itemId: string;
  // its type, as its connector says
  kind: string;
  title: string;
  url: string | null;
  publishedAt: Date | null;
  course: string | null;
  courseName: string | null;
  snippet: Snippet;
}

export type SearchResultView = FileResultView | PostResultView;

export interface SearchView {
  results: SearchResultView[];
}

// What a search may show: the reader's links holding what was found, in
// their order (own, groups', sets'), and where the contents found are kept
// as members
export interface Findable {
  findings: readonly FindingDto[];
  containers: readonly ContainedMember[];
}

interface Place {
  finding: FindingDto;
  member: string | null;
}

const courseOf = ({ course }: FindingDto) => ({
  course: course?.slug ?? null,
  courseName: course?.name ?? null,
});

const groupBy = (
  findings: readonly FindingDto[],
  key: (finding: FindingDto) => ContentHash | null,
) => {
  const groups = new Map<string, FindingDto[]>();
  for (const finding of findings) {
    const at = key(finding);
    if (at) groups.set(at, [...(groups.get(at) ?? []), finding]);
  }
  return groups;
};

// What search found, in its order. Of bytes: the reader's link whose name
// matched, or the member at the path that matched in an archive a link of
// theirs holds; else, by their text, their first link, or the first member
// of them in an archive a link holds; with its pages and the other items
// holding the same bytes. A name matched that no link of the reader's gives
// is never shown. Of an item's text, once, by its best match: by its words,
// the first link of the reader's naming it; by its title, the reader's link
// naming it under that title (a title no link of theirs gives, as a name,
// is never shown). Whatever no link of theirs holds is left out.
export function searchResults(
  hits: readonly TextHit[],
  { findings, containers }: Findable,
): SearchResultView[] {
  const holding = groupBy(findings, ({ contentHash }) => contentHash);
  const naming = groupBy(findings, ({ textHash }) => textHash);
  const kept = Map.groupBy(containers, ({ hash }) => hash);
  const memberOf = (hash: ContentHash): Place | undefined =>
    (kept.get(hash) ?? [])
      .map(({ container, path }) => {
        const finding = holding.get(container)?.[0];
        return finding && { finding, member: path };
      })
      .find(Boolean);
  return hits.flatMap(({ hash, pages, records }) => {
    const links = holding.get(hash) ?? [];
    const name = records
      .map((match) => {
        if (match.kind === 'title') {
          const finding = links.find(({ title }) => title === match.member);
          return finding && { match, place: { finding, member: null } };
        }
        if (match.kind === 'tree') {
          const finding = holding.get(match.record)?.[0];
          return finding && { match, place: { finding, member: match.member } };
        }
        return undefined;
      })
      .find(Boolean);
    const place: Place | undefined =
      name?.place ??
      (pages.length
        ? ((links[0] && { finding: links[0], member: null }) ?? memberOf(hash))
        : undefined);
    const found: SearchResultView[] = place
      ? [
          {
            type: place.member === null ? 'file' : 'member',
            itemId: place.finding.itemId,
            name: place.finding.title,
            member: place.member,
            ...courseOf(place.finding),
            pages: pages.map(({ page, processor, snippet }) => ({
              page,
              processor,
              snippet,
            })),
            matchedName: name?.match.snippet ?? null,
            sameContentIn: [
              ...new Set(
                links
                  .map(({ itemId }) => itemId)
                  .filter((itemId) => itemId !== place.finding.itemId),
              ),
            ],
          },
        ]
      : [];
    const post = records
      .map(({ kind, record, member, snippet }) => {
        const items = naming.get(record) ?? [];
        const item =
          kind === 'text'
            ? items[0]
            : kind === 'title'
              ? items.find(({ title }) => title === member)
              : undefined;
        return item && { item, snippet };
      })
      .find(Boolean);
    if (post) {
      const { item, snippet } = post;
      found.push({
        type: 'post',
        itemId: item.itemId,
        kind: item.type,
        title: item.title,
        url: item.url,
        publishedAt: item.publishedAt,
        ...courseOf(item),
        snippet,
      });
    }
    return found;
  });
}

// the hashes whose links a search's hits are shown by: the hits', and the
// archives a tree's match names
export const hashesOf = (hits: readonly TextHit[]) => [
  ...new Set(
    hits.flatMap(({ hash, records }) => [
      hash,
      ...records.flatMap(({ kind, record }) =>
        kind === 'tree' ? [record as ContentHash] : [],
      ),
    ]),
  ),
];
