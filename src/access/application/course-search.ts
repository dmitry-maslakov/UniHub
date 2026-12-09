import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ListVisibleContentQuery,
  ListVisibleItemsQuery,
  type CourseSlug,
  type Reader,
} from '../../catalog/contracts.js';
import {
  ListContainedQuery,
  SearchTextsQuery,
} from '../../processing/contracts.js';
import { Readable } from './readable.js';
import type { SearchRequest } from './search-request.js';
import { placesOf, searchResults, type SearchView } from './views.js';

// Search over what a user may read, for REST and MCP. The index knows
// nothing of who reads what: the user's scope (AccessScope) picks the
// courses, catalog the files and items they read through it, and only those
// are looked through: the files' contents, the members with a text of those
// that are archives, the files' names, those archives' members' paths and
// the items' texts. So a grant taken back, a group left, or a link closed,
// counts from the next search on. Every course the user reads is looked
// through, hidden or not; `shown` cuts a search of all courses to those
// they show among theirs (the web app's).
@Injectable()
export class CourseSearch {
  constructor(
    private readonly queries: QueryBus,
    private readonly readable: Readable,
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
    const read = course
      ? await this.inCourse(userId, course)
      : await this.everywhere(userId, shown);
    // only these kinds: the other's ids aren't given to the index
    const { courses } = read;
    const files = type === 'posts' ? [] : read.files;
    const posts = type === 'files' ? [] : read.posts;
    if (!files.length && !posts.length) return { results: [] };
    const archives = [...new Set(files.map(({ hash }) => hash))];
    const contained = archives.length
      ? await this.queries.execute(new ListContainedQuery(archives))
      : [];
    const places = placesOf(files, contained);
    const hits = await this.queries.execute(
      new SearchTextsQuery(
        q,
        {
          contents: [...places.keys()],
          posts: posts.map(({ itemId }) => itemId),
          files: files.map(({ fileId }) => fileId),
          archives,
        },
        limit,
      ),
    );
    return {
      results: searchResults(hits, { places, files, posts, courses }).slice(
        0,
        limit,
      ),
    };
  }

  private async inCourse(userId: string, slug: CourseSlug) {
    const { reader, course, rootIds } = await this.readable.course(
      userId,
      slug,
    );
    const [files, posts] = await this.visible(reader, rootIds);
    return { courses: [course], files, posts };
  }

  // the courses, to name a result's as the user sees them
  private async everywhere(userId: string, shown: boolean) {
    const { reader, courses: all } = await this.readable.courses(userId);
    const courses = shown ? all.filter(({ hidden }) => !hidden) : all;
    if (!courses.length) return { courses, files: [], posts: [] };
    const [files, posts] = await this.visible(
      reader,
      courses.flatMap(({ tops }) => tops.map(({ itemId }) => itemId)),
    );
    return { courses, files, posts };
  }

  // what the reader reads, of these top items
  private visible(reader: Reader, rootIds: string[]) {
    return Promise.all([
      this.queries.execute(new ListVisibleContentQuery(reader, rootIds)),
      this.queries.execute(new ListVisibleItemsQuery(reader, rootIds)),
    ]);
  }
}
