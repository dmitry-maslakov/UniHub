import { Logger } from '@nestjs/common';
import {
  contentIdOf,
  HubRefusedError,
  OutOfBudgetError,
  RateLimitedError,
  readPage,
  RequestFailedError,
  RobotsUnreadableError,
  SourceNotFoundError,
  UnreadablePageError,
  type Head,
  type Json,
  type RunContext,
  type RunItem,
  type SiteClient,
  type SitePage,
  type SiteRobots,
} from '@app/plugin-sdk';
import { fitted, stateOf, type State } from './pmwiki.state.js';
import {
  changesIn,
  changesOf,
  CONTENT,
  courseLinks,
  courseName,
  documentsIn,
  indexIn,
  isHome,
  ownAddress,
  pageName,
  pagesOf,
  timeOf,
  titleOf,
  wikiOf,
  type Document,
} from './pmwiki.wiki.js';

const PAGE_LIMIT = 8 * 1024 * 1024;
const DAY_MS = 86_400_000;

// What one page's trouble is, not the run's. `status` is the site's answer,
// when it gave one: 404 and 410 say the page is gone; `robots` that the
// site asks not to be read there.
class PageFailedError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly robots = false,
  ) {
    super(message);
  }
}

// a file the site answers with something that is none (an error, a login)
class FileNotServedError extends Error {}

const ok = (status: number) => status >= 200 && status < 300;
const where = (url: URL) => url.pathname + url.search;

// a course's key: its page's address, but its scheme
const idOf = (page: string) => {
  const url = new URL(page);
  return url.host + url.pathname + url.search;
};

export interface SyncOptions {
  // the wiki's address, as wikiAddress gives it
  wiki: string;
  revisitDays: number;
  // per run, as the client counts it
  maxRequests: number;
  run: RunContext;
  client: SiteClient;
}

interface Course {
  // its page's own address
  url: string;
  // its key
  id: string;
  name: string;
}

// a page as read, and where it was answered from
interface Read {
  page: SitePage;
  at: URL;
}

// One run over a wiki (README, PmWiki): its courses, then a pass of each
// that's due, each a Complete of its own once its list was whole.
export class Sync {
  private readonly logger = new Logger('PmwikiConnector');
  private state: State = stateOf(null);
  private readonly today = Math.floor(Date.now() / DAY_MS);
  private readonly hosts: ReadonlySet<string>;
  private readonly wikis: readonly string[];
  private robots?: Promise<SiteRobots>;
  // each page's last change, as the wiki's recent changes say this run
  private readonly changes = new Map<string, string>();
  // course pages read this run as the index's links were looked into
  private readonly pages = new Map<string, SitePage>();
  // courses whose list was told whole this run: the hub ignores that when
  // the run ends partial, so they are due again then
  private readonly completed = new Set<string>();
  private read = 0;
  private stored = 0;
  private left = 0;

  constructor(private readonly o: SyncOptions) {
    this.wikis = [o.wiki];
    this.hosts = new Set([new URL(o.wiki).host]);
  }

  private get run() {
    return this.o.run;
  }

  async execute() {
    this.state = stateOf(this.run.connection.state);
    // edited as the run goes, saved by its Finish
    this.run.state = this.state as unknown as Json;
    try {
      await this.catalog();
      await this.sync();
    } catch (error) {
      if (error instanceof OutOfBudgetError)
        this.logger.warn('out of requests: the next run goes on');
      else {
        // the run may end partial, and the hub then keeps what these
        // courses dropped: they are read again the next run
        for (const id of this.completed)
          if (this.state.courses[id]) this.state.courses[id].d = 0;
        throw error;
      }
    } finally {
      this.run.state = fitted(this.state) as unknown as Json;
      this.logger.log(
        `read ${this.read} courses, stored ${this.stored} files, ${this.left} left due`,
      );
    }
  }

  // The wiki's courses, as its index lists them, in the state. A wiki that
  // fails this run keeps what it listed before.
  private async catalog() {
    try {
      await this.wiki();
    } catch (error) {
      if (!(error instanceof PageFailedError)) throw error;
      this.logger.warn(`${this.o.wiki}: ${error.message}`);
      await this.run.fail('', 'down', { message: error.message });
    }
  }

  // The wiki's recent changes, then its index, read again when it changed,
  // is due, or wasn't got through, and the courses it links. What its links
  // are is kept as each is told, so a run that stops partway goes on from
  // there; at a revisit, those that were none are looked at again.
  private async wiki() {
    const s = this.state;
    const changes = await this.page(changesOf(this.o.wiki));
    if (!changes) throw new PageFailedError('its recent changes are no page');
    for (const [page, change] of changesIn(changes.page, this.hosts))
      this.changes.set(page, change);
    s.title = titleOf(changes.page);

    if (s.index === undefined || (s.index === null && this.revisit(s.d))) {
      const list = await this.page(pagesOf(this.o.wiki));
      s.index = list && indexIn(list.page, this.hosts);
      if (!s.index) {
        this.logger.warn(
          `${this.o.wiki}: no Teaching page, nor a Courses group`,
        );
        s.index = null;
        s.d = this.today;
        this.forget(Object.keys(s.courses));
        // no index lists a course: all the top level goes
        await this.run.complete('');
        return;
      }
    }
    if (!s.index) return;
    const change = this.changes.get(s.index) ?? null;
    const revisit = this.revisit(s.d);
    const retry = s.a !== undefined && s.a !== this.today;
    if (s.d && change === s.m && !revisit && !retry) return;

    const at = s.index;
    let index;
    try {
      index = await this.page(new URL(at));
    } finally {
      // looked for again next run, should it have moved
      if (!index) s.index = undefined;
    }
    if (!index) throw new PageFailedError(`${at}: no wiki page`);
    const own = ownAddress(index.page, index.at, this.hosts) ?? at;
    const linked = new Set<string>();
    const found = new Map<string, string>();
    let untold = false;
    for (const { url, name } of courseLinks(
      index.page,
      this.wikis,
      this.hosts,
    )) {
      linked.add(url);
      if (!(url in s.links) || (revisit && s.links[url] === null)) {
        const told = await this.courseAt(url);
        if (told === undefined) {
          untold = true;
          continue;
        }
        s.links[url] = told === url ? true : told;
      }
      const link = s.links[url];
      const course = link === true ? url : link;
      if (course && course !== own && !isHome(course, this.o.wiki))
        if (!found.has(course)) found.set(course, name);
    }
    for (const url of Object.keys(s.links))
      if (!linked.has(url)) delete s.links[url];
    // an index that holds documents of its own is a course of them
    if (documentsIn(index.page, this.o.wiki, this.hosts).length) {
      if (!found.has(own)) found.set(own, pageName(own));
      this.pages.set(own, index.page);
    }

    const ids = new Set<string>();
    for (const [url, name] of found) {
      const id = idOf(url);
      ids.add(id);
      const prev = s.courses[id];
      s.courses[id] = {
        m: prev?.m ?? null,
        d: prev?.d ?? 0,
        ...(prev?.a !== undefined && { a: prev.a }),
        n: courseName(name, s.title),
      };
    }
    // each course is told again, so that its own link is confirmed with
    // every read of the index: Complete confirms only what is under a scope
    await this.run.upsert(
      ...[...found].map(([url, name]) =>
        this.courseItem(
          { url, id: idOf(url), name: courseName(name, s.title) },
          this.changes.get(url) ?? null,
        ),
      ),
    );
    // a link that couldn't be told may be one of those not seen: nothing
    // is dropped till all are
    if (!untold) {
      this.forget(Object.keys(s.courses).filter((id) => !ids.has(id)));
      await this.run.complete('');
    }
    Object.assign(s, { m: change, d: this.today });
    if (untold) s.a = this.today;
    else delete s.a;
  }

  // courses no index links any longer, out of the state: the hub closes
  // them, and all under them, by the Complete of the top level
  private forget(ids: string[]) {
    for (const id of ids) delete this.state.courses[id];
  }

  // a course's own link
  private courseItem(course: Course, change: string | null): RunItem {
    const at = change ? timeOf(change) : null;
    return {
      key: course.id,
      type: 'course',
      title: course.name,
      url: course.url,
      ...(at && { updatedAt: at }),
    };
  }

  // The course page a link is: its own address, when it's a page of the
  // wiki; null when it's none, or the site says it isn't there to read;
  // undefined when it can't be told now.
  private async courseAt(url: string) {
    // read already this run, by another link
    if (this.pages.has(url)) return url;
    let read;
    try {
      read = await this.page(new URL(url));
    } catch (error) {
      if (!(error instanceof PageFailedError)) throw error;
      this.logger.warn(error.message);
      return error.robots || error.status === 404 || error.status === 410
        ? null
        : undefined;
    }
    const own = read && ownAddress(read.page, read.at, this.hosts);
    if (!read || !own || !wikiOf(own, this.wikis)) return null;
    this.pages.set(own, read.page);
    return own;
  }

  // a wiki's page, null when it's no wiki's (it has no #wikitext)
  private async page(url: URL): Promise<Read | null> {
    if (!(await this.robotsOf()).allowed(url))
      throw new PageFailedError(
        `${where(url)}: robots.txt disallows it`,
        undefined,
        true,
      );
    let answer;
    try {
      answer = await this.o.client.text(url, PAGE_LIMIT);
    } catch (error) {
      if (error instanceof RequestFailedError)
        throw new PageFailedError(error.message);
      throw error;
    }
    this.stopOn(answer.status);
    if (!ok(answer.status))
      throw new PageFailedError(
        `${where(url)}: the site answered ${answer.status}`,
        answer.status,
      );
    let page;
    try {
      page = await readPage(answer.body, answer.url, { content: CONTENT });
    } catch (error) {
      if (error instanceof UnreadablePageError)
        throw new PageFailedError(error.message);
      throw error;
    }
    return page && { page, at: answer.url };
  }

  // The site's robots.txt, asked once a run: one it can't read leaves the
  // wiki as it was this run, and a 429 or 503 ends the run.
  private async robotsOf() {
    this.robots ??= this.o.client.robots();
    try {
      return await this.robots;
    } catch (error) {
      if (!(error instanceof RobotsUnreadableError)) throw error;
      if (error.status !== null) this.stopOn(error.status);
      throw new PageFailedError(error.message);
    }
  }

  // the site asks us to stop: the run ends as the site limits it, its state
  // saved, and the next one goes on
  private stopOn(status: number) {
    if (status === 429 || status === 503) throw new RateLimitedError();
  }

  private revisit(day: number) {
    return this.today - day >= this.o.revisitDays;
  }

  // never read, failed on another day, changed, renamed, or due again
  private isDue(course: Course) {
    const cs = this.state.courses[course.id];
    if (cs.a === this.today) return false;
    if (!cs.d || cs.a !== undefined) return true;
    const change = this.changes.get(course.url);
    return (
      (change !== undefined && change !== cs.m) ||
      cs.n !== course.name ||
      this.revisit(cs.d)
    );
  }

  private spare() {
    return this.o.maxRequests - this.o.client.requests;
  }

  // The courses due, those never read first, then those read longest ago.
  // A course is passed whole when the run's requests leave one for its page
  // and one for each of its files; one that wouldn't fit even a run of its
  // own is passed as far as they go, and read again at its next revisit.
  private async sync() {
    const due = Object.entries(this.state.courses)
      .map(([id, cs]): Course => ({ id, url: `https://${id}`, name: cs.n }))
      .filter((course) => this.isDue(course))
      .sort((a, b) => {
        const x = this.state.courses[a.id];
        const y = this.state.courses[b.id];
        return (
          x.d - y.d || Number(x.a !== undefined) - Number(y.a !== undefined)
        );
      });
    this.left = due.length;
    for (const course of due) {
      if (await this.pass(course)) this.left--;
    }
  }

  // One course: its page, its files, and Complete of its list when that
  // was whole. True when the course is read as far as it can be this run.
  private async pass(course: Course) {
    const { run } = this;
    const url = new URL(course.url);
    const cached = this.pages.get(course.url);
    if (this.spare() < (cached ? 0 : 1)) return false;
    let read: Read | null;
    let robots: SiteRobots;
    try {
      read = cached ? { page: cached, at: url } : await this.page(url);
      robots = await this.robotsOf();
    } catch (error) {
      if (!(error instanceof PageFailedError)) throw error;
      await this.failed(
        course,
        error.message,
        error.status === 404 || error.status === 410,
      );
      return false;
    }
    if (!read) {
      await this.failed(course, `${where(url)}: no wiki page`);
      return false;
    }
    // another page in its place (a redirect, a login): its own is away
    const own = ownAddress(read.page, read.at, this.hosts);
    if (own !== course.url) {
      await this.failed(course, `${where(url)}: answered as ${own}`);
      return false;
    }

    const linked = documentsIn(read.page, this.o.wiki, this.hosts).filter(
      (doc) => robots.allowed(new URL(doc.url)),
    );
    // a HEAD each, at least
    const fits = linked.length <= this.spare();
    if (!fits && linked.length + 1 <= this.o.maxRequests) {
      this.logger.warn(
        `${where(url)}: its ${linked.length} files wait for a run's requests`,
      );
      return false;
    }
    const files = linked.slice(0, this.spare());
    let whole = files.length === linked.length;
    let soft = false;

    const change = this.changes.get(course.url) ?? null;
    const at = change ? timeOf(change) : null;
    await run.upsert(this.courseItem(course, change), {
      key: `${course.id}#wikitext`,
      parent: course.id,
      type: 'post',
      title: course.name,
      url: course.url,
      ...(at && { publishedAt: at }),
      mime: 'text/html',
      text: read.page.body,
    });
    for (const doc of files) {
      const outcome = await this.file(course, doc);
      if (outcome === 'unknown') whole = false;
      if (outcome === 'unknown' || outcome === 'failed') soft = true;
    }
    if (whole) {
      await run.complete(course.id);
      this.completed.add(course.id);
    }

    this.read++;
    this.state.courses[course.id] = {
      n: course.name,
      m: change,
      // a course too large for any run is read again at its revisit
      d: whole || !fits ? this.today : 0,
      ...(soft && { a: this.today }),
    };
    return whole;
  }

  // One file of a course: what the site says of it, then its bytes if the
  // hub lacks them. 'unknown' when the site fails to say; 'failed' when its
  // bytes can't be had (the file is told anyway, without them); 'gone'
  // when the site says it isn't there.
  private async file(course: Course, doc: Document) {
    const { run } = this;
    const key = `${course.id}|${doc.path}`;
    // a request for its HEAD, and one for its bytes should the hub lack
    // them: a Have the run can't follow with its bytes would hold them for
    // other runs till its lease ends
    if (this.spare() < 2) throw new OutOfBudgetError();
    const head = await this.headOf(doc);
    if (head === 'gone') {
      await run.remove([key]);
      return 'gone';
    }
    if (head === null) return 'unknown';
    const mime = head.type.split(';')[0].trim();
    // bytes are named only by what the site stamped them with
    const stamp = head.modified ?? undefined;
    const item: RunItem = {
      key,
      parent: course.id,
      type: 'file',
      title: doc.name,
      url: doc.url,
      ...(head.size !== null && { size: head.size }),
      ...(mime && { mime }),
      ...(head.modified && { updatedAt: head.modified }),
      ...(stamp && {
        contentId: contentIdOf({
          url: doc.url,
          lastModified: stamp,
          size: head.size ?? undefined,
        }),
      }),
    };
    try {
      const outcome = await run.content(item, () => this.download(doc));
      if (outcome === 'sent') this.stored++;
      return outcome === 'refused' ? 'failed' : 'told';
    } catch (error) {
      run.signal.throwIfAborted();
      if (
        error instanceof FileNotServedError ||
        error instanceof RequestFailedError
      ) {
        this.logger.warn(error.message);
        return 'failed';
      }
      if (
        error instanceof HubRefusedError &&
        error.reason === 'CONTENT_TOO_LARGE'
      ) {
        this.logger.warn(`${doc.path}: too large to keep`);
        return 'told';
      }
      throw error;
    }
  }

  // What the site says of a file: null when it says nothing it can be
  // taken by (a failure, another page's address, a page in a document's
  // place outside the uploads), 'gone' for a 404 or a 410.
  private async headOf(doc: Document): Promise<Head | 'gone' | null> {
    const url = new URL(doc.url);
    try {
      const head = await this.o.client.head(url);
      this.stopOn(head.status);
      if (head.status === 404 || head.status === 410) return 'gone';
      if (!ok(head.status)) {
        this.logger.warn(`${doc.path}: the site answered ${head.status}`);
        return null;
      }
      if (head.url.pathname !== url.pathname) {
        this.logger.warn(`${doc.path}: answered as ${head.url.pathname}`);
        return null;
      }
      if (head.type.includes('text/html') && !doc.upload) {
        this.logger.warn(`${doc.path}: answered with a page`);
        return null;
      }
      return head;
    } catch (error) {
      if (!(error instanceof RequestFailedError)) throw error;
      this.logger.warn(error.message);
      return null;
    }
  }

  // A file's bytes, as the site streams them. One it says is gone is
  // refused by the run as one file; a page in its place is none.
  private async download(doc: Document) {
    const url = new URL(doc.url);
    const answer = await this.o.client.stream(url);
    try {
      this.stopOn(answer.status);
      if (answer.status === 404 || answer.status === 410)
        throw new SourceNotFoundError(
          `${url.pathname}: the site says it is gone`,
        );
      if (!ok(answer.status))
        throw new FileNotServedError(
          `${url.pathname}: the site answered ${answer.status}`,
        );
      // a page in a file's place: a login, an error, another page
      if (
        answer.url.pathname !== url.pathname ||
        (answer.type.includes('text/html') && !doc.upload)
      )
        throw new FileNotServedError(
          `${url.pathname}: answered with another page`,
        );
      return answer.body;
    } catch (error) {
      answer.body.destroy();
      throw error;
    }
  }

  // the course stays as it was, and is tried again another day; one whose
  // page the site says is gone goes, with what's under it
  private async failed(course: Course, message: string, gone = false) {
    this.logger.warn(message);
    await this.run.fail(course.id, gone ? 'not_found' : 'down', { message });
    const cs = this.state.courses[course.id];
    this.state.courses[course.id] = { ...cs, a: this.today };
  }
}
