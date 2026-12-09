import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import type { ContentHash } from '@app/kernel';
import {
  FindNamedCourseQuery,
  ListFindingsQuery,
  type CourseSlug,
} from '../../catalog/contracts.js';
import {
  ListContainersQuery,
  SearchTextsQuery,
} from '../../processing/contracts.js';
import { NotReadableError } from './errors.js';
import { AccessScopes } from './scope.js';
import {
  hashesOf,
  searchResults,
  type SearchResultView,
  type SearchView,
} from './search-views.js';
import type { SearchRequest } from './search-request.js';
import { searchableOf, VisibleHashes } from './visible-hashes.js';

// Search over what a user may read, for REST and MCP. The index knows
// nothing of who reads what, and keys everything by sha256
// (connectors-v3.md, §4): the user's scope (AccessScope) gives the hashes
// they may find, before anything is ranked, kept a while per scope
// (VisibleHashes); what the index finds is then shown by the user's own
// links holding it. A link the user no longer reads, or a hash no link of
// theirs names, counts from the next search on (or once the kept hashes run
// out, for new bytes in a scope that stays the same). Every link the user
// reads is looked through, hidden or not; `shown` cuts a search of all
// courses to what they search by default (their own connections and those
// they subscribed to) and leaves out what they hide (the web app's).
@Injectable()
export class CourseSearch {
  constructor(
    private readonly queries: QueryBus,
    private readonly scopes: AccessScopes,
    private readonly visible: VisibleHashes,
  ) {}

  async search(
    userId: string,
    {
      q,
      course,
      type,
      limit,
      shown = false,
    }: SearchRequest & {
      shown?: boolean;
    },
  ): Promise<SearchView> {
    const scope = await this.scopes.of(userId);
    const { links, hashes, rootIds, hiddenBy } = course
      ? await this.inCourse(scope, course)
      : {
          links: shown ? scope.searchedByDefault() : scope.links(),
          hashes: await this.visible.searchable(scope, { byDefault: shown }),
          rootIds: undefined,
          hiddenBy: shown ? userId : undefined,
        };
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
    const findings = await this.queries.execute(
      new ListFindingsQuery(
        links,
        [...new Set([...found, ...containers.map((c) => c.container)])],
        { rootIds, hiddenBy },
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

  // the course as the user names it, if they read anything of it: what
  // they may find under its top items
  private async inCourse(
    scope: Awaited<ReturnType<AccessScopes['of']>>,
    slug: CourseSlug,
  ) {
    const links = scope.links();
    const named = scope.readsNothing
      ? null
      : await this.queries.execute(new FindNamedCourseQuery(links, slug));
    if (!named) throw new NotReadableError('course');
    const hashes = new Set(
      await searchableOf(this.queries, links, named.rootIds),
    );
    return { links, hashes, rootIds: named.rootIds, hiddenBy: undefined };
  }
}
