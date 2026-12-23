import { EventEmitter, once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type * as agents from 'request-filtering-agent';

// A Canvas for the specs, made up: canvas.example.edu, one course.

export const CANVAS_URL = 'https://canvas.example.edu';
// its hint, the first 5 characters, finds it in fixtures/canvas.json
export const TOKEN = '1~abcdefghijklmnopqrstuvwxyz';
// a second person's, whose answers differ (see viewerB)
export const TOKEN_B = '2~bbbbbbbbbbbbbbbbbbbbbbbbbb';
const FILES_HOST = 'https://files.example.edu';

const recorded = () =>
  JSON.parse(
    readFileSync(new URL('./fixtures/canvas.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;

// Canvas's answer to a request it won't serve the token's user
export const refusal = (status: number) =>
  HttpResponse.json(
    { status: 'unauthorized', errors: [{ message: 'user not authorized' }] },
    { status },
  );

// What a second student of the same Canvas sees: not the announcement for
// a section they are not in, nor the assignment only the first has; the
// exam solutions are open to them (the first's are locked), and they are in
// a course of their own.
export function viewerB(answers: Record<string, unknown>) {
  const own = (path: string) => answers[path] as { id: number }[];
  const topics = own('/api/v1/courses/101/discussion_topics');
  const assignments = own('/api/v1/courses/101/assignments');
  const files = own('/api/v1/courses/101/files') as unknown as {
    id: number;
    url: string;
    locked_for_user?: boolean;
  }[];
  const courses = answers['/api/v1/courses'] as object[];
  return {
    ...answers,
    '/api/v1/users/self': { id: 4343 },
    '/api/v1/courses': [
      ...courses,
      { id: 103, name: 'Networks', course_code: 'NET-2026' },
    ],
    '/api/v1/courses/101/discussion_topics': topics.filter((t) => t.id !== 702),
    '/api/v1/courses/101/assignments': assignments.filter((a) => a.id !== 902),
    '/api/v1/courses/101/files': files.map((f) =>
      f.id === 3003
        ? {
            ...f,
            url: 'https://canvas.example.edu/files/3003/download?download_frd=1&verifier=vvv3003',
            locked_for_user: false,
          }
        : f,
    ),
    '/api/v1/courses/103/tabs': [{ id: 'modules' }],
    '/api/v1/courses/103/modules': [],
    '/api/v1/courses/103/discussion_topics': [],
    '/api/v1/courses/103/assignments': [],
  } as Record<string, unknown>;
}

// Answers by path, as recorded in fixtures/canvas.json; a spec changes
// `answers` (a number answers with that status) or adds handlers to
// `server`. Downloads redirect to another host, as Canvas's do.
export class FakeCanvas {
  answers = recorded();
  // file id → content
  static readonly CONTENTS = {
    '3001': '%PDF lecture one',
    '3002': '%PDF schedule',
    '3003': '%PDF exam solutions',
  };
  contents: Record<string, string> = { ...FakeCanvas.CONTENTS };
  // another token's answers, by the token, for a second person
  viewers = new Map([[TOKEN_B, viewerB(recorded())]]);
  // the paths asked for, in order
  asked: string[] = [];
  readonly server = setupServer(
    http.get(`${CANVAS_URL}/files/:id/download`, ({ params }) =>
      HttpResponse.redirect(`${FILES_HOST}/${String(params.id)}`, 302),
    ),
    http.get(`${FILES_HOST}/:id`, ({ params }) => {
      this.asked.push(`download ${String(params.id)}`);
      return new HttpResponse(this.contents[String(params.id)]);
    }),
    http.get(`${CANVAS_URL}/api/v1/*`, ({ request }) => {
      const { pathname } = new URL(request.url);
      this.asked.push(pathname);
      const token = request.headers
        .get('authorization')
        ?.slice('Bearer '.length);
      const answers =
        token === TOKEN ? this.answers : this.viewers.get(token ?? '');
      if (!answers)
        return HttpResponse.json(
          { errors: [{ message: 'Invalid access token.' }] },
          {
            status: 401,
            headers: { 'www-authenticate': 'Bearer realm="canvas-lms"' },
          },
        );
      const answer = answers[pathname];
      if (answer === undefined) return refusal(404);
      if (typeof answer === 'number') return refusal(answer);
      return HttpResponse.json(answer);
    }),
  );

  // as made, for the next test
  reset() {
    this.answers = recorded();
    this.contents = { ...FakeCanvas.CONTENTS };
    this.viewers = new Map([[TOKEN_B, viewerB(recorded())]]);
    this.asked = [];
  }

  // for the tests of one spec: listening before, reset after each
  listen() {
    beforeAll(() => this.server.listen({ onUnhandledFrame: 'error' }));
    beforeEach(() => this.reset());
    afterEach(() => this.server.resetHandlers());
    afterAll(() => this.server.close());
    return this;
  }
}

// A file store on a socket of its own, for what msw can't fake: it sends
// part of a file and ends the connection; under /held/ it keeps it open
// instead, under /silent/ it never answers, and under /inside/ it
// redirects to an address of the hub's own network. Behind msw, a spec lets it
// through (passthrough()). It listens on loopback, which the sdk's guard
// on portal requests refuses (its own spec checks that), so a spec that
// downloads from it lets that one address in: vi.mock of
// request-filtering-agent with letInLoopback.
export class CuttingFileStore {
  url = '';
  // the paths asked for, in order
  readonly asked: string[] = [];
  // its end of the last connection, once closed (not once(), which a reset
  // would reject): the client gave up on the body by then
  closed = Promise.resolve();
  private readonly requests = new EventEmitter();
  private readonly server = createServer((req, res) => {
    this.asked.push(req.url ?? '');
    this.requests.emit('request');
    this.closed = new Promise((done) => req.socket.once('close', done));
    if (req.url?.startsWith('/silent/')) return;
    if (req.url?.startsWith('/inside/')) {
      res.writeHead(302, { location: 'http://10.0.0.7/latest/' }).end();
      return;
    }
    res.writeHead(200, { 'content-length': String(4 * 1024 * 1024) });
    res.write(Buffer.alloc(64 * 1024));
    if (!req.url?.startsWith('/held/')) req.socket.end();
  });

  // once this many requests have come
  async requested(count: number) {
    while (this.asked.length < count) await once(this.requests, 'request');
  }

  // for the tests of one spec
  listen() {
    beforeAll(async () => {
      this.server.listen(0, '127.0.0.1');
      await once(this.server, 'listening');
      const { port } = this.server.address() as AddressInfo;
      this.url = `http://127.0.0.1:${port}`;
    });
    beforeEach(() => {
      this.asked.length = 0;
    });
    afterAll(() => {
      this.server.closeAllConnections();
      this.server.close();
    });
    return this;
  }
}

// request-filtering-agent's agents, letting in the file store's address
export async function letInLoopback(
  original: () => Promise<typeof agents>,
): Promise<typeof agents> {
  const { RequestFilteringHttpAgent, RequestFilteringHttpsAgent, ...rest } =
    await original();
  const allow = { allowIPAddressList: ['127.0.0.1'] };
  return {
    ...rest,
    RequestFilteringHttpAgent: class extends RequestFilteringHttpAgent {
      constructor(options?: object) {
        super({ ...options, ...allow });
      }
    },
    RequestFilteringHttpsAgent: class extends RequestFilteringHttpsAgent {
      constructor(options?: object) {
        super({ ...options, ...allow });
      }
    },
  };
}
