import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

// A made-up farm of PmWiki sites for the specs, on faculty.example.edu:
// /ana/, a teacher's, and /dept/, a department's.
export const SITE = 'https://faculty.example.edu';
export const ANA = `${SITE}/ana/`;
export const DEPT = `${SITE}/dept/`;

export type Reply =
  | string
  | number
  | {
      status?: number;
      body?: string;
      headers?: Record<string, string>;
    };

// Answers GET and HEAD by pathname and query; what isn't set is a 404.
// A file's HEAD says its size, and the date it's given.
export class FakeSite {
  routes = new Map<string, Reply>();
  // "GET /path?query" and "HEAD /path", in order, and when
  asked: string[] = [];
  times: number[] = [];
  agents = new Set<string | null>();
  // the site is away: it answers every request with a 500
  down = false;
  readonly server = setupServer(
    http.all(`${SITE}/*`, ({ request }) => {
      const url = new URL(request.url);
      const at = url.pathname + url.search;
      this.asked.push(`${request.method} ${at}`);
      this.times.push(Date.now());
      this.agents.add(request.headers.get('user-agent'));
      const reply = this.down ? 500 : (this.routes.get(at) ?? 404);
      const head = request.method === 'HEAD';
      if (typeof reply === 'number')
        return new HttpResponse(null, { status: reply });
      const {
        status = 200,
        body = '',
        headers = {},
      } = typeof reply === 'string' ? { body: reply } : reply;
      return new HttpResponse(head ? null : body, {
        status,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-length': String(Buffer.byteLength(body)),
          ...headers,
        },
      });
    }),
  );

  set(at: string, reply: Reply) {
    this.routes.set(at.replace(SITE, ''), reply);
    return this;
  }

  // a file as the site serves it, of a date
  file(at: string, body: string, date = 'Tue, 25 Jan 2022 11:34:03 GMT') {
    const type = at.endsWith('.htm') ? 'text/html' : 'application/pdf';
    return this.set(at, {
      body,
      headers: { 'content-type': type, 'last-modified': date },
    });
  }

  // what was asked, the robots.txt aside, without the site
  get requests() {
    return this.asked.filter((a) => !a.endsWith('/robots.txt'));
  }

  // for the tests of one spec: listening before, reset after each
  listen() {
    beforeAll(() => this.server.listen({ onUnhandledFrame: 'error' }));
    beforeEach(() => {
      this.routes = new Map();
      this.asked = [];
      this.times = [];
      this.agents = new Set();
      this.down = false;
    });
    afterAll(() => this.server.close());
    return this;
  }
}

const path = (url: string) => url.replace(SITE, '');

// A page of a wiki as PmWiki's skins make one: its title, its actions'
// links at its own address, its text in #wikitext.
export function wikiPage(title: string, at: string, text: string) {
  const self = path(at);
  return `<!DOCTYPE html><html><head><title>${title} | Page</title></head><body>
<div id='wikihead'><a href='${self}?action=search'>Search</a><a href='/ana/Main/HomePage'>Home</a></div>
<div id='wikitext'>${text}</div>
<div id='wikifoot'><a href='${self}?action=edit'>Edit</a> <a href='${self}?action=diff'>History</a> <a href='${self}?action=print'>Print</a></div>
</body></html>`;
}

// Site.AllRecentChanges's list: each page's name, address and time
export const changes = (
  title: string,
  wiki: string,
  ...pages: (readonly [name: string, at: string, time: string])[]
) =>
  wikiPage(
    title,
    `${wiki}Site/AllRecentChanges`,
    `<ul>${pages
      .map(
        ([name, at, time]) =>
          `<li><a class='wikilink' href='${at}'>${name}</a>  . . . ${time} by <a class='createlinktext' href='${wiki}Profiles/Ana?action=edit'>ana</a>: </li>`,
      )
      .join('\n')}</ul>`,
  );

// Site.Search's list of pages: each group, and its pages, the group Main's
// at addresses without it, as PmWiki has them
export const pages = (
  title: string,
  wiki: string,
  ...groups: [group: string, names: string[]][]
) =>
  wikiPage(
    title,
    `${wiki}Site/Search`,
    `<div class='wikisearch'><dl>${groups
      .map(
        ([group, names]) =>
          `<dt><a class='wikilink' href='${wiki}${group}'>${group}</a> /</dt>${names
            .map(
              (name) =>
                `<dd><a class='wikilink' href='${wiki}${group === 'Main' ? '' : `${group}/`}${name}'>${name}</a></dd>`,
            )
            .join('')}`,
      )
      .join('')}</dl></div>`,
  );

// where the fakes ask a wiki's lists
export const changesAt = (wiki: string) => `${wiki}?n=Site.AllRecentChanges`;
export const pagesAt = (wiki: string) =>
  `${wiki}?n=Site.Search&action=search&q=%2F`;

// the made-up farm's course pages, by their own addresses
export const ALGEBRA = `${ANA}Algebra/Html`;
export const CALCULUS = `${ANA}Calculus`;
export const TEACHING = `${ANA}Teaching`;
export const STATISTICS = `${DEPT}Courses/Statistics`;
export const COURSES = `${DEPT}Courses`;
// a course's key: its address without the scheme
export const keyOf = (url: string) => url.replace('https://', '');
// a file's key: its course's, and its path
export const fileKey = (course: string, path: string) =>
  `${keyOf(course)}|${path}`;

// each page's last change, as its wiki's recent changes say it
export type Stamps = Record<string, string>;

// the recent changes again, as the stamps now say
export function setChanges(site: FakeSite, stamps: Stamps) {
  const list = (wiki: string, title: string) =>
    changes(
      title,
      wiki,
      ...Object.entries(stamps)
        .filter(([at]) => at.startsWith(wiki))
        .map(([at, time]) => [at.replace(wiki, ''), at, time] as const),
    );
  site.set(changesAt(ANA), list(ANA, 'Ana Anić'));
  site.set(changesAt(DEPT), list(DEPT, 'Department'));
}

// Ana's wiki lists, on its Teaching page: Algebra by another address of its
// page, Calculus, the department's Statistics (a page of another wiki), a
// plain page, a page on another site, her slides and her home page. The
// department's wiki has no Teaching page: its Courses group lists
// Statistics, and Ana's Algebra.
export function farm(site: FakeSite): Stamps {
  const stamps: Stamps = {
    [TEACHING]: '2026-11-20 10:00 UTC+1',
    [ALGEBRA]: '2026-11-18 12:01 UTC+1',
    [CALCULUS]: '2026-10-01 08:30 UTC+2',
    [COURSES]: '2026-09-01 09:00 UTC+1',
    [STATISTICS]: '2026-11-23 10:01 UTC+1',
  };
  setChanges(site, stamps);
  site.set(
    pagesAt(ANA),
    pages(
      'Ana Anić',
      ANA,
      ['Main', ['HomePage', 'Teaching', 'Calculus']],
      ['Algebra', ['Html']],
    ),
  );
  site.set(
    pagesAt(DEPT),
    pages('Department', DEPT, ['Courses', ['Courses', 'Statistics']]),
  );
  site.set(
    TEACHING,
    wikiPage(
      'Ana Anić',
      TEACHING,
      `<p>Current courses:</p><ul>
      <li><a class='urllink' href='${SITE}/~Ana/Algebra_X.html'>Algebra</a>, Software engineering, I year</li>
      <li><a class='wikilink' href='/ana/Calculus'>Calculus</a>, Mechanics, I year</li>
      <li><a class='urllink' href='/dept/Courses/Statistics'>Statistics</a>, Traffic, II year</li>
      <li><a class='urllink' href='/plain/notes.html'>Notes</a>, from before</li>
      <li><a class='urllink' href='https://elsewhere.example.org/x'>Other</a></li>
      </ul><p>Extra: <a href='http://faculty.example.edu/ana/uploads/Main/slides.pdf'>slides</a></p>
      <a class='wikilink' href='/ana/Main/HomePage'>Ana Home</a>`,
    ),
  );
  const algebra = wikiPage(
    'Ana Anić',
    ALGEBRA,
    `<p>FIRST TEST on Saturday, 28.11.2026.</p>
    <a href='/ana/uploads/Algebra/tasks.pdf'>Tasks</a>
    <a href='http://faculty.example.edu/ana/uploads/Algebra/results.htm'>Results</a>
    <a href='/books/theory.pdf'>Theory</a>
    <a href='/ana/Algebra/Html?action=upload&amp;upname=new.pdf'>new.pdf</a>
    <a href='/ana/uploads/Algebra/'>all</a>`,
  );
  site.set('/~Ana/Algebra_X.html', algebra);
  site.set(ALGEBRA, algebra);
  site.file('/ana/uploads/Algebra/tasks.pdf', 'TASKS');
  site.file('/ana/uploads/Algebra/results.htm', '<p>results</p>');
  site.file('/books/theory.pdf', 'THEORY');
  site.set(
    CALCULUS,
    wikiPage(
      'Ana Anić',
      CALCULUS,
      `<p>Limits.</p><a href='/ana/uploads/Main/limits.pdf'>Limits</a>`,
    ),
  );
  site.file('/ana/uploads/Main/limits.pdf', 'LIMITS');
  site.file('/ana/uploads/Main/slides.pdf', 'SLIDES');
  site.set('/plain/notes.html', '<html><body><p>Notes</p></body></html>');
  site.set(
    `${ANA}Main/HomePage`,
    wikiPage('Ana Anić', `${ANA}Main/HomePage`, '<p>Welcome</p>'),
  );
  site.set(
    COURSES,
    wikiPage(
      'Department',
      COURSES,
      `<ul><li><a class='wikilink' href='/dept/Courses/Statistics'>Statistics</a>, Traffic, II year</li>
      <li><a class='wikilink' href='/ana/Algebra/Html'>Algebra</a> for everyone</li></ul>`,
    ),
  );
  site.set(
    STATISTICS,
    wikiPage(
      'Department',
      STATISTICS,
      `<p>Exam in room A1.</p><a href='/dept/uploads/Courses/exam.pdf'>Exam</a>`,
    ),
  );
  site.file('/dept/uploads/Courses/exam.pdf', 'EXAM');
  return stamps;
}
