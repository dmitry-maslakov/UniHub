import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

// A site for the specs, made up: faculty.example.edu.
export const SITE = 'https://faculty.example.edu';
const ELSEWHERE = 'https://elsewhere.example.org';

export type Reply =
  | string
  | number
  | {
      status?: number;
      body?: string;
      headers?: Record<string, string>;
      // the body, then the connection drops
      end?: 'cut';
    };

// Answers by pathname; what isn't set is a 404.
export class FakeSite {
  routes = new Map<string, Reply>();
  // every request fails, as when the site is down
  down = false;
  // "GET /path", in order, and when
  asked: string[] = [];
  times: number[] = [];
  agents = new Set<string | null>();
  // the addresses asked of with HEAD
  heads: string[] = [];
  // called with each address asked of, before it is answered
  onAsk?: (pathname: string) => void;
  // what another origin was asked, which nothing should
  elsewhere: string[] = [];
  readonly server = setupServer(
    http.get(`${SITE}/*`, async ({ request }) => {
      const { pathname } = new URL(request.url);
      this.asked.push(pathname);
      this.times.push(Date.now());
      this.agents.add(request.headers.get('user-agent'));
      this.onAsk?.(pathname);
      if (this.down) return new HttpResponse(null, { status: 500 });
      const reply = this.routes.get(pathname) ?? 404;
      if (typeof reply === 'number')
        return new HttpResponse(null, { status: reply });
      if (typeof reply === 'string') return new HttpResponse(reply);
      const body = reply.end
        ? new ReadableStream({
            start(stream) {
              stream.enqueue(new TextEncoder().encode(reply.body ?? ''));
              stream.error(new Error('cut'));
            },
          })
        : (reply.body ?? null);
      return new HttpResponse(body, {
        status: reply.status ?? 200,
        headers: reply.headers,
      });
    }),
    http.head(`${SITE}/*`, ({ request }) => {
      const { pathname } = new URL(request.url);
      this.heads.push(pathname);
      if (this.down) return new HttpResponse(null, { status: 500 });
      const reply = this.routes.get(pathname) ?? 404;
      if (typeof reply === 'number')
        return new HttpResponse(null, { status: reply });
      if (typeof reply === 'string') return new HttpResponse(null);
      return new HttpResponse(null, {
        status: reply.status ?? 200,
        headers: reply.headers,
      });
    }),
    http.get(`${ELSEWHERE}/*`, ({ request }) => {
      this.elsewhere.push(new URL(request.url).pathname);
      return new HttpResponse('elsewhere');
    }),
  );

  set(path: string, reply: Reply) {
    this.routes.set(path, reply);
    return this;
  }

  // for the tests of one spec: listening before, reset after each
  listen() {
    beforeAll(() => this.server.listen({ onUnhandledFrame: 'error' }));
    beforeEach(() => {
      this.routes = new Map();
      this.down = false;
      this.asked = [];
      this.times = [];
      this.agents = new Set();
      this.heads = [];
      this.onAsk = undefined;
      this.elsewhere = [];
    });
    afterEach(() => this.server.resetHandlers());
    afterAll(() => this.server.close());
    return this;
  }
}

// a sitemap listing these pages, each a path or [path, lastmod]
export const sitemap = (...pages: (string | [string, string])[]) =>
  `<?xml version="1.0"?><urlset>${pages
    .map((page) => {
      const [path, lastmod] = typeof page === 'string' ? [page] : page;
      const loc = path.startsWith('http') ? path : `${SITE}${path}`;
      return `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
    })
    .join('\n')}</urlset>`;

export const page = (main: string, title = 'A page') =>
  `<html><head><title>${title}</title></head><body><nav>menu</nav><main>${main}</main></body></html>`;

export const TEXT =
  'Notes of the lecture, with enough words to be worth reading.';
