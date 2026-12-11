import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import type { ContentHash } from '@app/kernel';
import { ListFindingsQuery, type FindingDto } from '../../catalog/contracts.js';
import {
  CoursePlacementsOfQuery,
  CourseSettingsOfQuery,
  type CoursePlacement,
} from '../../connections/contracts.js';
import {
  ListContainersQuery,
  SearchTextsQuery,
} from '../../processing/contracts.js';
import { Readable } from './readable.js';
import { AccessScopes, type AccessScope } from './scope.js';
import {
  hashesOf,
  searchResults,
  type SearchResultView,
  type SearchView,
} from './search-views.js';
import type { SearchRequest, SearchScope } from './search-request.js';
import { searchableOf, VisibleHashes } from './visible-hashes.js';

// a promise made on first asking, and the same one after
const once = <T>(make: () => Promise<T>) => {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
};

interface Read {
  courses: () => ReturnType<Readable['coursesIn']>;
  placements: () => Promise<CoursePlacement[]>;
}

// Search over what a user may read, for REST and MCP. The index knows
// nothing of who reads what, and keys everything by sha256
// (connectors-v3.md, §4): the user's scope (AccessScope) gives the hashes
// they may find, before anything is ranked, kept a while per scope
// (VisibleHashes); what the index finds is then shown by the user's own
// links holding it. A link the user no longer reads, or a hash no link of
// theirs names, counts from the next search on (or once the kept hashes run
// out, for new bytes in a scope that stays the same). Every link the user
// reads is looked through, whatever the mode of its course; `scope`
// `default` cuts a search of all courses to those on My courses or in
// search (README, Course modes), the web app's, before anything is ranked.
// A search of one course looks through it whatever its mode. What's found
// in a course the user placed in another (README, Course placement) is
// named by that one, as they see it.
@Injectable()
export class CourseSearch {
  constructor(
    private readonly queries: QueryBus,
    private readonly scopes: AccessScopes,
    private readonly visible: VisibleHashes,
    private readonly readable: Readable,
  ) {}

  async search(
    userId: string,
    {
      q,
      course,
      type,
      limit,
      scope: covered = 'all',
    }: SearchRequest & {
      scope?: SearchScope;
    },
  ): Promise<SearchView> {
    const scope = await this.scopes.of(userId);
    const links = scope.links();
    // the user's courses as they see them and their placements, each asked
    // for once in a search, by whatever needs them first
    const read: Read = {
      courses: once(() => this.readable.coursesIn(scope)),
      placements: once(() =>
        this.queries.execute(new CoursePlacementsOfQuery(scope.userId)),
      ),
    };
    const rootIds = course
      ? (await this.readable.courseIn(scope, course, read.courses())).rootIds
      : covered === 'default'
        ? await this.byDefault(scope, read)
        : undefined;
    const hashes = course
      ? new Set(await searchableOf(this.queries, links, rootIds))
      : await this.visible.searchable(scope, { rootIds });
    if (hashes && !hashes.size) return { results: [] };
    const hits = await this.queries.execute(
      new SearchTextsQuery(
        q,
        {
          hashes: hashes && ([...hashes] as ContentHash[]),
          contents: type !== 'posts',
          texts: type !== 'files',
        },
        limit,
      ),
    );
    if (!hits.length) return { results: [] };
    const found = hashesOf(hits);
    const containers = await this.queries.execute(
      new ListContainersQuery(found),
    );
    const findings = await this.placed(
      read,
      await this.queries.execute(
        new ListFindingsQuery(
          links,
          [...new Set([...found, ...containers.map((c) => c.container)])],
          { rootIds },
        ),
      ),
    );
    // a title matched is looked for as either (the index can't tell a
    // file's name from a post's title): what the reader didn't ask for goes
    const asked = (result: SearchResultView) =>
      type === undefined || (type === 'posts') === (result.type === 'post');
    return {
      results: searchResults(hits, { findings, containers })
        .filter(asked)
        .slice(0, limit),
    };
  }

  // Findings named by the courses the user sees them in: catalog names a
  // top item's by its admin's course or as a course of its own, so only
  // a user with placements has any to rename
  private async placed(read: Read, findings: FindingDto[]) {
    if (!(await read.placements()).length) return findings;
    const { courses } = await read.courses();
    const courseOf = new Map(
      courses.flatMap(({ slug, name, tops }) =>
        tops.map(({ itemId }) => [itemId, { slug, name }] as const),
      ),
    );
    return findings.map((finding) => ({
      ...finding,
      course:
        (finding.rootId !== null && courseOf.get(finding.rootId)) ||
        finding.course,
    }));
  }

  // the top items of the courses the user keeps on My courses or in search
  // (kept a while: VisibleHashes.rootsByDefault)
  private async byDefault(scope: AccessScope, read: Read) {
    const [settings, placements] = await Promise.all([
      this.queries.execute(new CourseSettingsOfQuery(scope.userId)),
      read.placements(),
    ]);
    return this.visible.rootsByDefault(
      scope,
      settings,
      placements,
      async () => {
        const { courses } = await read.courses();
        return courses
          .filter(({ mode }) => mode !== 'background')
          .flatMap(({ tops }) => tops.map(({ itemId }) => itemId));
      },
    );
  }
}
