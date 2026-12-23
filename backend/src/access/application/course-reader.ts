import { basename } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import pLimit from 'p-limit';
import { readUpTo } from '@app/plugin-sdk';
import {
  CourseReads,
  type CourseSlug,
  type Reader,
} from '../../catalog/contracts.js';
import { ConnectionReads } from '../../connections/contracts.js';
import {
  HtmlText,
  MemberReads,
  TextReads,
} from '../../processing/contracts.js';
import { BlobStore } from '../../storage/contracts.js';
import {
  NotReadableError,
  NotViewableError,
  TextBusyError,
  ViewBusyError,
} from './errors.js';
import { noCoursesNote } from './no-courses.js';
import type { FilesAt, Page, TextAt, ViewAt } from './page.js';
import { Readable } from './readable.js';
import { PageRenderer } from './renderer.js';
import { VIEW_LIMITS, viewKind } from './viewable.js';
import { suggestedHost } from './suggestions.js';
import {
  courseView,
  fileView,
  itemView,
  type CourseDetailsView,
} from './views.js';

export const VIEW_SLOTS = 2;
export const MAX_WAITING = 8;
export const PAGE_SLOTS = 4;
export const MAX_PAGES_WAITING = 32;

// What a user reads, for every way in (REST, MCP): each course, item or
// file checked as readable.ts says, then read from its owner.
@Injectable()
export class CourseReader {
  private readonly logger = new Logger(CourseReader.name);
  // pictures drawn at once: each can hold a PDF's bytes three times over and
  // up to 2 GiB of WebAssembly memory, so a few, and a short queue behind
  private readonly slots = pLimit(VIEW_SLOTS);

  // pages read out of their HTML at once, each in a thread and a heap of
  // its own
  private readonly pages = pLimit(PAGE_SLOTS);

  constructor(
    private readonly reads: CourseReads,
    private readonly connections: ConnectionReads,
    private readonly textReads: TextReads,
    private readonly memberReads: MemberReads,
    private readonly html: HtmlText,
    private readonly readable: Readable,
    private readonly blobs: BlobStore,
    private readonly renderer: PageRenderer,
  ) {}

  // the user's courses, those they hide too
  async courses(userId: string) {
    const { courses } = await this.readable.courses(userId);
    return courses.map(courseView);
  }

  // One course, and for a course of its own not on My courses, the course
  // on My courses it may be placed in (README, Course placement): the one
  // sharing the most files with it by content, as the user reads both
  async course(userId: string, slug: CourseSlug): Promise<CourseDetailsView> {
    const { reader, courses } = await this.readable.courses(userId);
    const course = courses.find((c) => c.slug === slug);
    if (!course) throw new NotReadableError('course');
    if (course.mode === 'main')
      return { ...courseView(course), suggestedInto: null };
    const candidates = new Map(
      courses
        .filter((c) => c.mode === 'main' && c.slug !== slug)
        .flatMap(({ slug, name, tops }) =>
          tops.map(({ itemId }) => [itemId, { slug, name }] as const),
        ),
    );
    const shared = await this.reads.shared(
      reader,
      course.tops.map(({ itemId }) => itemId),
      [...candidates.keys()],
    );
    return {
      ...courseView(course),
      suggestedInto: suggestedHost(shared, candidates),
    };
  }

  // why the user reads no course, for an agent to tell them: no connection
  // they read through yet; `sourcesUrl` is where they connect one
  async noCourses(userId: string, sourcesUrl: string) {
    const connections = await this.connections.accessible(userId);
    return noCoursesNote(connections, sourcesUrl);
  }

  async items(userId: string, slug: CourseSlug, { offset, limit }: Page) {
    const { reader, rootIds } = await this.readable.course(userId, slug);
    const items = await this.reads.items(reader, rootIds, offset, limit);
    return items.map(itemView);
  }

  // one item, as a search finds it
  async item(userId: string, itemId: string) {
    const reader = await this.readable.reader(userId);
    return itemView(await this.readable.item(reader, itemId));
  }

  // an item's text: HTML, when its connector says it is, as plain text, any
  // other as it was sent
  async itemText(userId: string, itemId: string) {
    const reader = await this.readable.reader(userId);
    const { textHash, mime, url } = await this.readable.item(reader, itemId);
    const text = textHash === null ? null : await this.reads.text(textHash);
    if (text === null) throw new NotReadableError('item');
    return {
      text: mime === 'text/html' ? await this.plain(itemId, text, url) : text,
    };
  }

  // HTML that can't be read, or has no words in it, as it was sent: a post
  // with a text is never answered empty
  private async plain(itemId: string, html: string, url: string | null) {
    if (this.pages.pendingCount >= MAX_PAGES_WAITING) throw new TextBusyError();
    try {
      return (await this.pages(() => this.html.readable(html, url))) || html;
    } catch (error) {
      this.logger.warn(
        `item ${itemId}: its HTML is answered as sent: ${(error as Error).message}`,
      );
      return html;
    }
  }

  // a page of a course's files, or those right under the item named
  async files(
    userId: string,
    slug: CourseSlug,
    { offset, limit, item }: Page & Pick<FilesAt, 'item'>,
  ) {
    const { reader, rootIds } = await this.readable.course(userId, slug);
    const files = await this.reads.files(reader, rootIds, offset, limit, item);
    return files.map(fileView);
  }

  async file(userId: string, fileId: string) {
    const reader = await this.readable.reader(userId);
    const file = await this.readable.file(reader, fileId);
    const texts = file.contentHash
      ? await this.textReads.list(file.contentHash)
      : [];
    return { ...fileView(file), texts };
  }

  // a page of the members of an archive (or another container) the file
  // holds, none if it holds none, or no content yet
  async members(userId: string, fileId: string, { offset, limit }: Page) {
    const reader = await this.readable.reader(userId);
    const file = await this.readable.file(reader, fileId);
    return file.contentHash
      ? this.memberReads.list(file.contentHash, offset, limit)
      : [];
  }

  // one page of the file's text, or a member's; the page's longest text
  // unless a processor is named
  async text(
    userId: string,
    fileId: string,
    { page, processor, member }: TextAt,
  ) {
    const { hash } = await this.readableContent(
      await this.readable.reader(userId),
      fileId,
      member,
    );
    const text = await this.textReads.page(hash, page, processor);
    if (!text) throw new NotReadableError('page');
    return text;
  }

  // One page of every text there is of the file, or a member's, the longest
  // first, with how many pages the longest-paged of them has.
  async texts(
    userId: string,
    fileId: string,
    { page, member }: Omit<TextAt, 'processor'>,
  ) {
    const { hash } = await this.readableContent(
      await this.readable.reader(userId),
      fileId,
      member,
    );
    const found = await this.textReads.pageTexts(hash, page);
    if (found.length === 0) throw new NotReadableError('page');
    return {
      page,
      pages: Math.max(...found.map(({ pages }) => pages)),
      texts: found.map(({ processor, version, text }) => ({
        processor,
        version,
        text,
      })),
    };
  }

  // the file's bytes, or a member's, with its name and media type
  async content(userId: string, fileId: string, member?: string) {
    return this.contentOf(await this.readable.reader(userId), fileId, member);
  }

  // the file as a picture, read as content() is: a JPEG of an image, or of a
  // page of a PDF (`pages` and `page` null for an image). Anything else, or
  // too large, is not viewable; a page past the last is not found.
  async view(userId: string, fileId: string, { page, member }: ViewAt) {
    const { hash, name, mime } = await this.readableContent(
      await this.readable.reader(userId),
      fileId,
      member,
    );
    const kind = viewKind(mime, name);
    if (!kind) throw new NotViewableError('neither a picture nor a PDF');
    // a slot is taken before the blob is read, so those waiting hold nothing
    if (this.slots.pendingCount >= MAX_WAITING) throw new ViewBusyError();
    return this.slots(async () => {
      const source = await readUpTo(
        await this.blobs.get(hash),
        VIEW_LIMITS[kind],
      );
      if (!source) throw new NotViewableError('too large');
      if (kind === 'image')
        return {
          name,
          data: await this.renderer.image(source),
          mime: 'image/jpeg' as const,
          pages: null,
          page: null,
        };
      const shown = await this.renderer.pdf(source, page);
      return {
        name,
        data: shown.data,
        mime: 'image/jpeg' as const,
        pages: shown.pages,
        page,
      };
    });
  }

  // What content() would open, without opening it: the name, the folder
  // (the archive's, for a member), the size of the bytes kept, and catalog's
  // id of its top item. For a member, `archive` is its archive file's name.
  // Both check through readableContent, so they can't drift apart.
  async entry(userId: string, fileId: string, member?: string) {
    return this.entryOf(await this.readable.reader(userId), fileId, member);
  }

  // entry() and content() for many files, the user's scope asked once
  async readingFiles(userId: string) {
    const reader = await this.readable.reader(userId);
    return {
      entry: (fileId: string, member?: string) =>
        this.entryOf(reader, fileId, member),
      content: (fileId: string, member?: string) =>
        this.contentOf(reader, fileId, member),
    };
  }

  // Each course the user reads, by the id of each of its top items, which
  // a file's `course` is
  async courseNames(userId: string) {
    const { courses } = await this.readable.courses(userId);
    return new Map(
      courses.flatMap(({ slug, name, tops }) =>
        tops.map(({ itemId }) => [itemId, { slug, name }] as const),
      ),
    );
  }

  private async contentOf(reader: Reader, fileId: string, member?: string) {
    const { hash, name, mime } = await this.readableContent(
      reader,
      fileId,
      member,
    );
    return { name, mime, stream: await this.blobs.get(hash) };
  }

  private async entryOf(reader: Reader, fileId: string, member?: string) {
    const { hash, name, path, size, course, archive } =
      await this.readableContent(reader, fileId, member);
    return {
      name,
      path,
      // what is stored: a source's size may be rounded, stale or none
      size: size ?? (await this.blobs.size(hash)),
      course,
      archive,
    };
  }

  // A file whose bytes the hub doesn't have yet has nothing to read; a member is read only inside a file the
  // user may read, and only if it was kept.
  private async readableContent(
    reader: Reader,
    fileId: string,
    member?: string,
  ) {
    const file = await this.readable.file(reader, fileId);
    if (!file.contentHash) throw new NotReadableError('file');
    const at = { path: file.path, course: file.rootId };
    if (member === undefined)
      return {
        ...at,
        hash: file.contentHash,
        name: file.name,
        mime: file.mime,
        size: null,
        archive: undefined,
      };
    const found = await this.memberReads.find(file.contentHash, member);
    if (!found) throw new NotReadableError('member');
    return { ...at, ...found, name: basename(member), archive: file.name };
  }
}
