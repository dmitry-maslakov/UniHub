import { Logger } from '@nestjs/common';
import type { Readable } from 'node:stream';
import {
  contentIdOf,
  HubRefusedError,
  OutOfBudgetError,
  RequestFailedError,
  SourceDownError,
  SourceForbiddenError,
  SourceNotFoundError,
  UnreadablePageError,
  type Json,
  type RunContext,
  type SiteClient,
  type SiteRobots,
} from '@app/plugin-sdk';
import type { Section } from './website.config.js';
import { MIN_TEXT_CHARS, readPage, type Document } from './website.page.js';
import { listed, type Listed } from './website.sitemap.js';
import { fit, stateOf, unread, type State } from './website.state.js';

const MIB = 1024 * 1024;
const SITEMAP_LIMIT = 16 * MIB;
const PAGE_LIMIT = 8 * MIB;
const FAILURES_IN_A_ROW = 20;
// a page that looks gone or wrong (not found, its content gone or too short,
// another page's answer) is removed when a later day says so too
const DAYS_TO_CONFIRM = 2;
const WRONG_IN_A_ROW = 5;
const GONE_IN_A_ROW = 10;
const DAY_MS = 86_400_000;
const REMOVE_BATCH = 100;

// the site keeps failing or asks us to stop (a 503): the run ends partial,
// told as the source down, and the next one goes on from the state
class StopRunError extends Error {}
// many pages gone at once is the site's doing: none is removed
class SiteGoneError extends StopRunError {}

// what one page's trouble is, not the run's
const isPageTrouble = (error: unknown) =>
  (error instanceof HubRefusedError && error.reason === 'INVALID_ITEM') ||
  error instanceof RangeError ||
  error instanceof UnreadablePageError;

// the same pathname, a trailing slash aside
const sameApart = (a: URL, b: URL) =>
  a.pathname.replace(/(?<=.)\/$/, '') === b.pathname.replace(/(?<=.)\/$/, '');

const ok = (status: number) => status >= 200 && status < 300;

export interface CrawlOptions {
  run: RunContext;
  client: SiteClient;
  section: Section;
  // the site's origin, https://faculty.example.edu
  origin: string;
  robots: SiteRobots;
  // when the run ends by itself (epoch ms), partial and with its state
  // saved: a run the hub stops loses it
  deadline: number;
}

// The key of a page, a document or a section: the site's host and the
// pathname, which every connection that reads the page names it by, so the
// page is one thing whoever's section it is in (connectors-v3.md, section 2)
export const keyOf = (origin: string, pathname: string) =>
  `${new URL(origin).host}${pathname}`;

// A section's own key, by its list (its sitemap and what it includes and
// excludes of it). A pathname never holds a #, so it can't be a page's
export const sectionKeyOf = (origin: string, list: string) =>
  `${keyOf(origin, list)}#section`;

// One run over a section of a site (README, Website). The section is the
// course, a page a post under it and a document a file under its page; the
// state keeps when each page was read, and a run that read what was due says
// the rest is unchanged
export class Crawl {
  private readonly logger = new Logger('WebsiteConnector');
  private state: State = { v: 1, pages: {} };
  private readonly today = Math.floor(Date.now() / DAY_MS);
  private readonly sectionKey: string;
  private failures = 0;
  private wrong = 0;
  private gone = 0;
  // pages confirmed gone, removed once the run isn't stopped by a streak
  private confirmed: string[] = [];
  // the documents a page took in this run: another page that links one
  // leaves it where it is
  private readonly claimed = new Set<string>();
  // the pages the run sent
  private readonly sent = new Set<string>();
  private read = 0;
  private stored = 0;
  private removed = 0;
  private left = 0;

  constructor(private readonly o: CrawlOptions) {
    this.sectionKey = sectionKeyOf(o.origin, o.section.list);
  }

  async run() {
    const { run } = this.o;
    this.state = stateOf(run.state);
    run.state = this.state as unknown as Json;
    try {
      await this.crawl();
    } catch (error) {
      if (error instanceof OutOfBudgetError) {
        this.logger.warn('out of requests or time: the next run goes on');
        run.markPartial();
      } else if (error instanceof StopRunError) {
        this.logger.warn(`${error.message}: the next run goes on`);
        if (error instanceof SiteGoneError) this.confirmed = [];
        run.markPartial();
        await run.fail('', 'down', { message: error.message });
      } else throw error;
    } finally {
      await this.removeConfirmed().catch(this.ifAborted);
      const dropped = fit(this.state);
      if (dropped)
        this.logger.warn(`the state is full: forgot ${dropped} pages`);
      this.logger.log(
        `read ${this.read} pages, stored ${this.stored} documents, removed ${this.removed}, ${this.left} left due`,
      );
    }
  }

  private readonly ifAborted = (error: unknown) => {
    if (!this.o.run.signal.aborted) throw error;
  };

  private readonly allowed = (url: URL) => this.o.robots.allowed(url);

  private async crawl() {
    const { run, origin, section } = this.o;
    await run.upsert({
      key: this.sectionKey,
      type: 'course',
      title: section.name,
      url: origin,
    });
    // alone: a refusal of a page's batch mustn't take the course with it
    await run.flush();
    const sitemap = await this.sitemap();
    if (!sitemap) return;
    await this.removeUnlisted(sitemap);
    const { pages } = this.state;
    const readAt = (path: string) => pages[path]?.d || -Infinity;
    const due = sitemap
      .filter((page) => this.allowed(page.url) && this.isDue(page))
      .sort(
        (a, b) =>
          // pages that failed last, so that they can't starve the rest
          Number(pages[a.path]?.a !== undefined) -
            Number(pages[b.path]?.a !== undefined) ||
          readAt(a.path) - readAt(b.path) ||
          (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
      );
    this.left += due.length;
    for (const page of due) await this.page(page);
    if (run.partial) return;
    // what was not due is what the sitemap said it was
    run.facts.unchanged = true;
    // A run that sent every page the section should have a link for has
    // seen the whole of it: what it didn't confirm is gone, the pages of a
    // state that was lost included. A page robots.txt disallows, or that was
    // read and has nothing to keep, has no link to send.
    const kept = sitemap.filter(
      (page) => this.allowed(page.url) && !this.notKept(page.path),
    );
    if (kept.length && kept.every(({ path }) => this.sent.has(path)))
      await run.complete(this.sectionKey);
  }

  // null: the sitemap failed, and the section waits for the next run
  private async sitemap() {
    const { client, run, origin, section } = this.o;
    const url = new URL(section.sitemap, origin);
    try {
      const answer = await client.text(url, SITEMAP_LIMIT);
      if (!ok(answer.status))
        throw new RequestFailedError(url, `answered ${answer.status}`);
      return listed(answer.body, origin, section);
    } catch (error) {
      if (!(error instanceof RequestFailedError)) throw error;
      this.logger.warn(`the sitemap failed, ${error.message}`);
      run.markPartial();
      await run.fail('', 'down', { message: error.message });
      return null;
    }
  }

  // pages the sitemap no longer lists are gone, unless it lists so few of
  // them that it is likelier broken
  private async removeUnlisted(sitemap: Listed[]) {
    const listedPaths = new Set(sitemap.map(({ path }) => path));
    const mine = Object.keys(this.state.pages);
    const gone = mine.filter((path) => !listedPaths.has(path));
    if (!gone.length) return;
    if ((mine.length - gone.length) * 2 < mine.length)
      return this.logger.warn(
        `the sitemap lists ${mine.length - gone.length} of ${mine.length} pages: nothing removed`,
      );
    const keys = gone.flatMap((path) =>
      this.state.pages[path].k ? [this.pageKey(path)] : [],
    );
    for (let i = 0; i < keys.length; i += REMOVE_BATCH)
      await this.o.run.remove(keys.slice(i, i + REMOVE_BATCH));
    this.removed += keys.length;
    for (const path of gone) delete this.state.pages[path];
  }

  // read, and nothing in it to keep (a page that failed or looks gone is not
  // known to be)
  private notKept(path: string) {
    const read = this.state.pages[path];
    return (
      !!read &&
      !!read.d &&
      !read.k &&
      read.a === undefined &&
      read.b === undefined
    );
  }

  // the run's time is up: ends it like the request budget does
  private tick() {
    if (Date.now() >= this.o.deadline) throw new OutOfBudgetError();
  }

  private pageKey(path: string) {
    return keyOf(this.o.origin, path);
  }

  private isDue({ path, lastmod }: Listed) {
    const { revisitDays } = this.o.section;
    const read = this.state.pages[path];
    if (read?.a === this.today) return false;
    // never read, or to be read again: it failed
    if (!read || !read.d || read.a !== undefined) return true;
    // a lastmod that is always today says nothing: the days do
    if (revisitDays) return this.today - read.d >= revisitDays;
    return lastmod !== null && lastmod !== read.m;
  }

  private async page(listing: Listed) {
    this.tick();
    try {
      await this.readOne(listing);
    } catch (error) {
      if (!isPageTrouble(error)) throw error;
      this.failed(listing.path, (error as Error).message);
    }
  }

  private async readOne(listing: Listed) {
    const { client, run, section } = this.o;
    const { path, url } = listing;
    const prior = this.state.pages[path];
    let answer;
    try {
      answer = await client.text(url, PAGE_LIMIT);
    } catch (error) {
      if (error instanceof RequestFailedError)
        return this.failed(path, error.message);
      throw error;
    }
    const { status } = answer;
    if (status === 503) throw new StopRunError(`the site answered ${status}`);
    if (status === 404 || status === 410) {
      this.left--;
      if (++this.gone >= GONE_IN_A_ROW)
        throw new SiteGoneError(`${GONE_IN_A_ROW} pages gone in a row`);
      return this.suspect(
        listing,
        `${path}: the site answered ${status}`,
        true,
      );
    }
    if (this.gone) {
      this.gone = 0;
      await this.removeConfirmed();
    }
    if (!ok(status))
      return this.failed(path, `${path}: the site answered ${status}`);
    if (!sameApart(answer.url, url))
      return this.failed(path, `${path}: answered as ${answer.url.pathname}`);

    const page = await readPage(answer.body, answer.url, section);
    this.failures = 0;
    this.read++;
    this.left--;
    if (!page || (page.textChars < MIN_TEXT_CHARS && !page.documents.length)) {
      if (!page)
        this.logger.warn(`${path}: none of ${section.content} on the page`);
      // a post that was kept is not dropped on one look
      if (prior?.k)
        return this.suspect(listing, `${path}: nothing to keep in it`);
      return this.mark(listing, false);
    }
    this.wrong = 0;

    const key = this.pageKey(path);
    const stamp = new Date(listing.lastmod ?? NaN);
    const dated =
      !section.revisitDays && !Number.isNaN(stamp.getTime()) ? stamp : null;
    // sent now, so that the hub's refusal of it is this page's trouble
    await run.upsert({
      key,
      parent: this.sectionKey,
      type: section.kind,
      title: page.title,
      url: url.href,
      ...(dated && { publishedAt: dated }),
      text: page.body,
    });
    await run.flush();
    this.sent.add(path);

    if (section.files) {
      // the list under the page: a document it no longer links is closed
      const documents = page.documents.filter((doc) =>
        this.allowed(new URL(doc.url)),
      );
      const walked = await run.scope(key, async () => {
        for (const doc of documents) await this.document(key, doc, dated);
        return true;
      });
      if (!walked) {
        // out of requests: the page is left for the next run
        if (run.partial) throw new OutOfBudgetError();
        // a document failed to come: the page is tried again another day
        this.state.pages[path] = {
          ...(this.state.pages[path] ?? unread()),
          k: true,
          a: this.today,
        };
        return;
      }
    }
    this.mark(listing, true);
  }

  // A document of a page: one thing whichever page links it, under the first
  // that did in this run. It stays while a page that links it does: the next
  // read of that page sends it again, under that page.
  private async document(parent: string, doc: Document, dated: Date | null) {
    const { run, client } = this.o;
    if (this.claimed.has(doc.path)) return;
    this.tick();
    this.claimed.add(doc.path);
    const url = new URL(doc.url);
    const head = await client.head(url).catch((error: unknown) => {
      // the download tells what the document's trouble is
      if (error instanceof RequestFailedError) return null;
      throw error;
    });
    const known = head && ok(head.status) ? head : null;
    const modified = known?.modified ?? dated;
    const size = known?.size ?? null;
    const item = {
      key: this.pageKey(doc.path),
      parent,
      type: 'file',
      title: doc.name,
      url: doc.url,
      mime: doc.mime,
      ...(size !== null && { size }),
      ...(modified && { updatedAt: modified }),
      // the document's own date, else the page's; a site that gives none
      // has it read again each day the page is
      contentId: contentIdOf({
        url: doc.url,
        ...(modified
          ? { lastModified: modified }
          : { version: `day-${this.today}` }),
        ...(size !== null && { size }),
      }),
    };
    let download: Readable | undefined;
    try {
      await run.content(item, async () => {
        const body = await this.download(doc, url);
        download = body;
        return body;
      });
      this.stored++;
    } catch (error) {
      if (
        !(error instanceof HubRefusedError) ||
        error.reason !== 'CONTENT_TOO_LARGE'
      )
        throw error;
      // shown, but not given: the hub keeps no bytes of it
      this.logger.warn(`${doc.path}: too large to keep`);
      const { contentId: _named, ...bare } = item;
      await run.upsert(bare);
    } finally {
      download?.destroy();
    }
  }

  // The document's bytes as the site gives them, or what the site said of it
  private async download(doc: Document, url: URL): Promise<Readable> {
    const { status, body, url: from, type } = await this.o.client.stream(url);
    const refuse = (error: Error) => {
      body.destroy();
      return error;
    };
    if (status === 404 || status === 410)
      throw refuse(
        new SourceNotFoundError(`${doc.path}: the site answered ${status}`),
      );
    if (status === 401 || status === 403)
      throw refuse(
        new SourceForbiddenError(`${doc.path}: the site answered ${status}`),
      );
    if (!ok(status))
      throw refuse(
        new SourceDownError(`${doc.path}: the site answered ${status}`),
      );
    // a page in a document's place: a login, an error, another file
    if (type.includes('text/html') || !sameApart(from, url))
      throw refuse(
        new SourceNotFoundError(`${doc.path}: answered with another page`),
      );
    return body;
  }

  private mark({ path, lastmod }: Listed, k: boolean) {
    this.state.pages[path] = {
      m: lastmod,
      d: this.today,
      ...(k && { k }),
    };
    if (k) this.sent.add(path);
  }

  // The page looks gone or wrong, which one look can't tell from the site
  // having a bad day: it stays as it is, tried again another day, and goes
  // when a later day agrees. `gone` is the site's 404 or 410.
  private async suspect(listing: Listed, message: string, gone = false) {
    const { path } = listing;
    this.logger.warn(message);
    const next = { ...(this.state.pages[path] ?? unread()) };
    next.b = (next.b ?? 0) + 1;
    next.a = this.today;
    this.state.pages[path] = next;
    if (!gone && ++this.wrong >= WRONG_IN_A_ROW)
      throw new StopRunError(`${WRONG_IN_A_ROW} pages looked wrong in a row`);
    if (next.b < DAYS_TO_CONFIRM || !next.k) return;
    if (gone) this.confirmed.push(path);
    else await this.drop(listing);
  }

  // the page stays as it was, and is tried again another day
  private failed(path: string, message: string) {
    this.logger.warn(message);
    const known = this.state.pages[path] ?? unread();
    this.state.pages[path] = { ...known, a: this.today };
    if (++this.failures >= FAILURES_IN_A_ROW)
      throw new StopRunError(`${FAILURES_IN_A_ROW} requests failed in a row`);
  }

  // the pages 404 or 410 confirmed gone, once no streak says it's the site
  private async removeConfirmed() {
    const paths = this.confirmed;
    this.confirmed = [];
    for (const path of paths) await this.removePage(path);
  }

  // a page whose post is gone, and the documents under it
  private async drop(listing: Listed) {
    await this.o.run.remove([this.pageKey(listing.path)]);
    this.removed++;
    this.mark(listing, false);
  }

  private async removePage(path: string) {
    const read = this.state.pages[path];
    if (!read) return;
    if (read.k) {
      await this.o.run.remove([this.pageKey(path)]);
      this.removed++;
    }
    delete this.state.pages[path];
  }
}
