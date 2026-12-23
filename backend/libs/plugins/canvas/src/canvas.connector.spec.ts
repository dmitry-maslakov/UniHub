import { http, HttpResponse, passthrough } from 'msw';
import { connectorContract, RecordingHub } from '@app/plugin-sdk/testing';
import { RETRY } from './canvas-api.js';
import { canvasSettings } from './canvas.config.js';
import { CanvasConnector } from './canvas.connector.js';
import {
  CANVAS_URL,
  CuttingFileStore,
  FakeCanvas,
  refusal,
  TOKEN,
  TOKEN_B,
} from './canvas.fakes.js';

// the file store listens on loopback (CuttingFileStore)
vi.mock('request-filtering-agent', async (original) =>
  (await import('./canvas.fakes.js')).letInLoopback(original),
);

const canvas = new FakeCanvas().listen();
const store = new CuttingFileStore().listen();
const H = 'canvas.example.edu';
const COURSE = '/api/v1/courses/101';
const TOKEN_PATH = '/api/v1/users/self/tokens/1~abc';

const connector = (sites: string[] = [CANVAS_URL]) =>
  new CanvasConnector({ sites: sites as never, userAgent: 'test' });
const going = new AbortController().signal;

// a person's connection, the one of its hub
const idOf = new WeakMap<RecordingHub, string>();
function connect(token = TOKEN) {
  const hub = new RecordingHub();
  const id = hub.connect({
    kind: 'account',
    settings: { site: CANVAS_URL },
    secrets: { token },
  });
  idOf.set(hub, id);
  return { hub, id, sync: () => hub.sync(connector(), id) };
}

const keysOf = (hub: RecordingHub) =>
  hub.links(idOf.get(hub)!).map((t) => t.key);
const thing = (hub: RecordingHub, key: string) =>
  hub.links(idOf.get(hub)!).find((t) => t.key === `${H}/${key}`);

const withoutId = (path: string, id: number) => {
  const all = canvas.answers[path] as { id: number }[];
  canvas.answers[path] = all.filter((one) => one.id !== id);
};

// the whole of what the fixture's token sees
const WHOLE = [
  'course:101',
  'course:101/tab:announcements',
  'course:101/tab:assignments',
  'course:101/tab:files',
  'course:101/tab:modules',
  'course:101/tab:pages',
  'topic:701',
  'topic:702',
  'module:501',
  'page:801',
  'page:802',
  'assignment:901',
  'assignment:902',
  'folder:2',
  'file:3001',
  'file:3002',
  'file:3003',
]
  .map((key) => `${H}/${key}`)
  .sort();

// a source that answers slowly would make this spec slow: its retries run
// at once
const delay = RETRY.delayFactor;
beforeAll(() => {
  RETRY.delayFactor = 1;
});
afterAll(() => {
  RETRY.delayFactor = delay;
});

connectorContract('canvas', () => connector(), {
  a: {
    kind: 'account',
    settings: { site: CANVAS_URL },
    secrets: { token: TOKEN },
  },
  b: {
    kind: 'account',
    settings: { site: CANVAS_URL },
    secrets: { token: TOKEN_B },
  },
  // the announcement for a section, an assignment given to some; and a
  // course of the other's own
  onlyA: [`${H}/topic:702`, `${H}/assignment:902`],
  onlyB: [`${H}/course:103`],
  break: () => {
    canvas.answers['/api/v1/courses'] = 503;
  },
  restore: () => undefined,
  remove: () => {
    withoutId(`${COURSE}/assignments`, 901);
    return `${H}/assignment:901`;
  },
});

describe('CanvasConnector, a run', () => {
  it('sends the course as a tree of tabs, each with what it lists', async () => {
    const { hub, sync } = connect();
    await sync();

    expect(keysOf(hub)).toEqual(WHOLE);
    const parents = Object.fromEntries(
      hub
        .links(idOf.get(hub)!)
        .map((t) => [t.key.slice(H.length + 1), t.parent]),
    );
    const of = (key: string) => parents[key]?.slice(H.length + 1);
    expect(of('course:101')).toBeUndefined();
    expect(of('course:101/tab:files')).toBe('course:101');
    // under its folder, by the folder's own name; 'unfiled' is the tab
    expect(of('folder:2')).toBe('course:101/tab:files');
    expect(thing(hub, 'folder:2')).toMatchObject({
      type: 'folder',
      title: 'Lectures',
    });
    expect(of('file:3001')).toBe('folder:2');
    expect(of('file:3002')).toBe('course:101/tab:files');
    expect(of('topic:701')).toBe('course:101/tab:announcements');
    expect(of('page:801')).toBe('course:101/tab:pages');
    // linked by a module only
    expect(of('page:802')).toBe('course:101/tab:modules');
    expect(of('module:501')).toBe('course:101/tab:modules');
    // a course not yet open to its students is not sent
    expect(keysOf(hub)).not.toContain(`${H}/course:102`);
    expect(thing(hub, 'course:101')).toMatchObject({
      title: 'Operating Systems',
      type: 'course',
    });
  });

  it("sends an announcement's, a page's and an assignment's body as its text, not in its meta", async () => {
    const { sync } = connect();
    const { items } = await sync();
    const sent = (key: string) => items.find((i) => i.key === `${H}/${key}`);

    expect(sent('topic:701')?.text).toBe('<p>The schedule is attached.</p>');
    expect(sent('page:801')?.text).toBe('<p>Lectures on Mondays.</p>');
    expect(sent('topic:701')?.mime).toBe('text/html');
    expect(sent('page:801')?.mime).toBe('text/html');
    expect(sent('assignment:901')?.mime).toBe('text/html');
    // of its text: none without one
    expect(sent('assignment:902')?.mime).toBeUndefined();
    // read on its own, for a module links it
    expect(sent('page:802')?.text).toBe('<p>Write a shell.</p>');
    expect(sent('assignment:901')?.text).toBe('<p>Fork a process.</p>');
    expect(sent('topic:701')?.meta).not.toHaveProperty('message');
    expect(sent('page:801')?.meta).not.toHaveProperty('body');
    expect(sent('assignment:901')?.meta).toMatchObject({ points_possible: 10 });
    expect(sent('assignment:901')?.meta).not.toHaveProperty('description');
  });

  it('names a file by its id and update, and sends its bytes; a locked one is shown with none', async () => {
    const { hub, sync } = connect();
    await sync();

    expect(thing(hub, 'file:3001')).toMatchObject({
      contentId: `${H}/file:3001@2026-10-02T12:00:00Z`,
      hash: expect.any(String),
    });
    expect(hub.bytes(idOf.get(hub)!, `${H}/file:3001`)?.toString()).toBe(
      '%PDF lecture one',
    );
    expect(thing(hub, 'file:3003')).toBeDefined();
    expect(thing(hub, 'file:3003')?.contentId).toBeUndefined();
  });

  it('downloads nothing the hub has, and a new version of a file once', async () => {
    const { sync } = connect();
    await sync();
    canvas.asked = [];
    await sync();
    expect(canvas.asked.filter((path) => path.startsWith('download'))).toEqual(
      [],
    );

    const files = canvas.answers[`${COURSE}/files`] as {
      id: number;
      updated_at: string;
    }[];
    files.find((f) => f.id === 3001)!.updated_at = '2026-11-01T00:00:00Z';
    canvas.contents['3001'] = '%PDF lecture one, again';
    await sync();
    expect(canvas.asked.filter((path) => path.startsWith('download'))).toEqual([
      'download 3001',
    ]);
  });

  it('nests folders, moves a file between them, and closes one emptied', async () => {
    const folders = canvas.answers[`${COURSE}/folders`] as object[];
    canvas.answers[`${COURSE}/folders`] = [
      ...folders,
      {
        id: 5,
        name: '2026',
        full_name: 'course files/Lectures/2026',
        parent_folder_id: 2,
      },
    ];
    const files = canvas.answers[`${COURSE}/files`] as {
      id: number;
      folder_id: number;
    }[];
    const lecture = files.find((f) => f.id === 3001)!;
    lecture.folder_id = 5;
    const { hub, sync } = connect();
    await sync();
    expect(thing(hub, 'folder:5')).toMatchObject({
      parent: `${H}/folder:2`,
      title: '2026',
    });
    expect(thing(hub, 'file:3001')?.parent).toBe(`${H}/folder:5`);

    lecture.folder_id = 2;
    canvas.asked = [];
    await sync();
    expect(thing(hub, 'folder:5')).toBeUndefined();
    expect(thing(hub, 'file:3001')).toMatchObject({
      parent: `${H}/folder:2`,
      hash: expect.any(String),
    });
    expect(canvas.asked).not.toContain('download 3001');
  });

  it("hangs a file and a folder from the tab when this user can't list the folder above them", async () => {
    const folders = canvas.answers[`${COURSE}/folders`] as object[];
    canvas.answers[`${COURSE}/folders`] = [
      ...folders,
      {
        id: 6,
        name: 'Hidden child',
        full_name: 'course files/Hidden/Hidden child',
        parent_folder_id: 99,
      },
    ];
    const files = canvas.answers[`${COURSE}/files`] as {
      id: number;
      folder_id: number;
    }[];
    canvas.answers[`${COURSE}/files`] = [
      ...files,
      { ...files[1], id: 3005, display_name: 'a.pdf', folder_id: 98 },
      { ...files[1], id: 3006, display_name: 'b.pdf', folder_id: 6 },
    ];
    const { hub, sync } = connect();
    await sync();
    const tab = `${H}/course:101/tab:files`;
    expect(thing(hub, 'file:3005')?.parent).toBe(tab);
    expect(thing(hub, 'folder:6')?.parent).toBe(tab);
    expect(thing(hub, 'file:3006')?.parent).toBe(`${H}/folder:6`);
  });

  it('closes a folder gone whole, with the folders in it, and keeps its files moved out', async () => {
    const folders = canvas.answers[`${COURSE}/folders`] as {
      id: number;
    }[];
    canvas.answers[`${COURSE}/folders`] = [
      ...folders,
      {
        id: 5,
        name: '2026',
        full_name: 'course files/Lectures/2026',
        parent_folder_id: 2,
      },
    ];
    const files = canvas.answers[`${COURSE}/files`] as {
      id: number;
      folder_id: number;
    }[];
    files.find((f) => f.id === 3001)!.folder_id = 5;
    const { hub, sync } = connect();
    await sync();
    expect(thing(hub, 'folder:2')).toBeDefined();
    expect(thing(hub, 'folder:5')).toBeDefined();

    canvas.answers[`${COURSE}/folders`] = folders.filter((f) => f.id !== 2);
    for (const file of files) if (file.folder_id !== 3) file.folder_id = 1;
    canvas.asked = [];
    await sync();
    expect(thing(hub, 'folder:2')).toBeUndefined();
    expect(thing(hub, 'folder:5')).toBeUndefined();
    expect(thing(hub, 'file:3001')).toMatchObject({
      parent: `${H}/course:101/tab:files`,
      hash: expect.any(String),
    });
    expect(canvas.asked).not.toContain('download 3001');
  });

  it("keeps the course's picture out, and closes it when its folder turns out to be the picture's", async () => {
    const folders = canvas.answers[`${COURSE}/folders`] as object[];
    const files = canvas.answers[`${COURSE}/files`] as { id: number }[];
    const folder = {
      id: 4,
      name: 'pics',
      full_name: 'course files/pics',
      parent_folder_id: 1,
    };
    canvas.answers[`${COURSE}/folders`] = [...folders, folder];
    canvas.answers[`${COURSE}/files`] = [
      ...files,
      { ...files[1], id: 3004, display_name: 'card.png', folder_id: 4 },
    ];
    const { hub, sync } = connect();
    await sync();
    expect(thing(hub, 'file:3004')).toBeDefined();
    expect(thing(hub, 'folder:4')).toBeDefined();

    folder.full_name = 'course files/course_image';
    await sync();
    expect(thing(hub, 'file:3004')).toBeUndefined();
    expect(thing(hub, 'folder:4')).toBeUndefined();
    expect(thing(hub, 'file:3001')).toBeDefined();
  });

  it('reads the pages and files modules link to when their tabs are hidden, hung from the modules', async () => {
    canvas.answers[`${COURSE}/tabs`] = [
      { id: 'home' },
      { id: 'modules' },
      { id: 'pages', hidden: true },
    ];
    const { hub, sync } = connect();
    await sync();

    for (const listing of ['pages', 'folders', 'files'])
      expect(canvas.asked).not.toContain(`${COURSE}/${listing}`);
    const keys = keysOf(hub);
    expect(keys).toEqual(
      expect.arrayContaining(
        ['page:801', 'page:802', 'file:3001'].map((k) => `${H}/${k}`),
      ),
    );
    expect(keys).not.toContain(`${H}/course:101/tab:pages`);
    expect(keys).not.toContain(`${H}/course:101/tab:files`);
    expect(thing(hub, 'page:801')?.parent).toBe(`${H}/course:101/tab:modules`);
    // listed nowhere, but attached to an announcement: with it alone
    expect(thing(hub, 'file:3002')?.parent).toBe(`${H}/topic:701`);
    expect(thing(hub, 'file:3003')).toBeUndefined();
  });

  it('closes what hung from a tab hidden since', async () => {
    const { hub, sync } = connect();
    await sync();
    canvas.answers[`${COURSE}/tabs`] = [{ id: 'modules' }];
    await sync();

    expect(keysOf(hub)).not.toContain(`${H}/course:101/tab:pages`);
    expect(thing(hub, 'file:3003')).toBeUndefined();
    expect(thing(hub, 'page:801')?.parent).toBe(`${H}/course:101/tab:modules`);
  });

  it('closes an attachment taken off its announcement, and one linked no more', async () => {
    canvas.answers[`${COURSE}/tabs`] = [{ id: 'modules' }];
    const { hub, sync } = connect();
    await sync();
    expect(thing(hub, 'file:3002')).toBeDefined();

    const topics = canvas.answers[`${COURSE}/discussion_topics`] as {
      attachments: object[];
    }[];
    topics[0].attachments = [];
    await sync();
    expect(thing(hub, 'file:3002')).toBeUndefined();
    expect(thing(hub, 'file:3001')).toBeDefined();
  });

  it('reads on past a page or a file a module links to that is refused', async () => {
    canvas.answers[`${COURSE}/tabs`] = [{ id: 'modules' }];
    canvas.answers[`${COURSE}/pages/syllabus`] = 403;
    canvas.answers[`${COURSE}/files/3001`] = 404;
    const { hub, sync } = connect();
    await sync();

    expect(thing(hub, 'page:801')).toBeUndefined();
    expect(thing(hub, 'page:802')).toBeDefined();
    expect(thing(hub, 'file:3001')).toBeUndefined();
  });

  it('keeps what modules link to when Canvas is away for one of them, and says no Complete of the modules tab', async () => {
    canvas.answers[`${COURSE}/tabs`] = [{ id: 'modules' }];
    const { hub, sync } = connect();
    await sync();
    expect(thing(hub, 'page:801')).toBeDefined();

    canvas.answers[`${COURSE}/pages/syllabus`] = 503;
    const run = await sync();

    expect(run.fails).toEqual([
      expect.objectContaining({
        scope: `${H}/course:101/tab:modules`,
        kind: 'down',
      }),
    ]);
    expect(run.completes).not.toContain(`${H}/course:101/tab:modules`);
    expect(thing(hub, 'page:801')).toBeDefined();
    expect(thing(hub, 'page:802')).toBeDefined();
    expect(thing(hub, 'file:3001')).toBeDefined();
  });

  it('closes a course the user has left, and one Canvas says is closed to them', async () => {
    const { hub, sync } = connect();
    await sync();

    canvas.answers[`${COURSE}/tabs`] = 403;
    await sync();
    expect(keysOf(hub)).toEqual([]);

    canvas.answers[`${COURSE}/tabs`] = recordedTabs();
    await sync();
    expect(keysOf(hub)).toEqual(WHOLE);
    canvas.answers['/api/v1/courses'] = [];
    await sync();
    expect(keysOf(hub)).toEqual([]);
  });

  it('closes a tab Canvas refuses, whole, and keeps the others', async () => {
    const { hub, sync } = connect();
    await sync();
    canvas.answers[`${COURSE}/assignments`] = 403;
    const run = await sync();

    expect(run.fails).toEqual([
      expect.objectContaining({
        scope: `${H}/course:101/tab:assignments`,
        kind: 'forbidden',
      }),
    ]);
    expect(thing(hub, 'assignment:901')).toBeUndefined();
    expect(thing(hub, 'topic:701')).toBeDefined();
  });

  it('takes nothing away from a tab that fails for Canvas being away', async () => {
    const { hub, sync } = connect();
    await sync();
    canvas.answers[`${COURSE}/assignments`] = 503;
    const run = await sync();

    expect(run.fails).toEqual([
      expect.objectContaining({
        scope: `${H}/course:101/tab:assignments`,
        kind: 'down',
      }),
    ]);
    expect(thing(hub, 'assignment:901')).toBeDefined();
    // the course is not whole this run, so none of its other tabs' Complete
    // is spoiled: only the course's own
    expect(run.completes).not.toContain(`${H}/course:101`);
    expect(run.completes).toContain(`${H}/course:101/tab:files`);
  });

  it('fails a file whose download Canvas refuses alone, and closes it', async () => {
    canvas.server.use(
      http.get(`${CANVAS_URL}/files/3002/download`, () => refusal(404)),
    );
    const { hub, sync } = connect();
    const run = await sync();

    expect(thing(hub, 'file:3002')).toBeUndefined();
    expect(thing(hub, 'file:3001')?.hash).toBeDefined();
    expect(thing(hub, 'topic:701')).toBeDefined();
    expect(run.fails).toEqual([
      expect.objectContaining({ scope: `${H}/file:3002`, kind: 'not_found' }),
    ]);
  });

  it('goes on past a download cut off partway, and has it the next run', async () => {
    canvas.server.use(
      http.get(`${CANVAS_URL}/files/3001/download`, () =>
        HttpResponse.redirect(`${store.url}/3001`, 302),
      ),
      http.get(`${store.url}/*`, () => passthrough()),
    );
    const { hub, sync } = connect();
    const run = await sync();

    expect(run.fails).toEqual([
      expect.objectContaining({ scope: `${H}/file:3001`, kind: 'down' }),
    ]);
    expect(thing(hub, 'file:3001')?.hash).toBeUndefined();
    expect(thing(hub, 'file:3002')?.hash).toBeDefined();

    canvas.server.resetHandlers();
    await sync();
    expect(thing(hub, 'file:3001')?.hash).toBeDefined();
  });

  it('ends the run with the connection rejected when Canvas no longer takes the token', async () => {
    const { hub, id, sync } = connect('1~revoked');
    const run = await sync();

    expect(run.fails).toEqual([
      expect.objectContaining({ scope: '', kind: 'auth' }),
    ]);
    expect(hub.connection(id).status).toBe('rejected');
    expect(keysOf(hub)).toEqual([]);
  });

  it('ends it so too when the token is refused in the middle of a run', async () => {
    canvas.server.use(
      http.get(`${CANVAS_URL}${COURSE}/assignments`, () =>
        HttpResponse.json(
          { errors: [{ message: 'Invalid access token.' }] },
          {
            status: 401,
            headers: { 'www-authenticate': 'Bearer realm="canvas-lms"' },
          },
        ),
      ),
    );
    const { hub, id, sync } = connect();
    const run = await sync();

    expect(run.fails.map((f) => f.kind)).toContain('auth');
    expect(hub.connection(id).status).toBe('rejected');
  });

  it('tells the hub when the token expires, as Canvas says, and goes on when it says nothing', async () => {
    const { hub, id, sync } = connect();
    await sync();
    expect(hub.connection(id).expiresAt).toEqual(
      new Date('2026-12-30T08:00:00Z'),
    );

    delete canvas.answers[TOKEN_PATH];
    const second = connect();
    await second.sync();
    expect(second.hub.connection(second.id).expiresAt).toBeUndefined();
    expect(keysOf(second.hub)).toEqual(WHOLE);
  });

  it('stops when the run does', async () => {
    const stop = new AbortController();
    canvas.server.use(
      http.get(`${CANVAS_URL}${COURSE}/folders`, () => {
        stop.abort(new Error('the app is shutting down'));
        return refusal(500);
      }),
    );
    const { hub, id } = connect();
    await expect(
      hub.sync(connector(), id, { signal: stop.signal }),
    ).rejects.toThrow('shutting down');
  });
});

describe('CanvasConnector, as a person connects', () => {
  const configure = (
    answers: Record<string, unknown>,
    options: { sites?: string[]; signal?: AbortSignal } = {},
  ) =>
    connector(options.sites).configure(
      { kind: 'account', answers, owner: 'user' },
      options.signal ?? going,
    );
  const own = { site: CANVAS_URL, token: TOKEN };

  it("takes the site and the token, and knows the person by Canvas's id alone", async () => {
    expect(await configure({ ...own, site: ` ${H}/courses/1 ` })).toEqual({
      done: {
        settings: { site: CANVAS_URL },
        secrets: { token: TOKEN },
        label: H,
        identity: `${H}/user:4242`,
        expiresAt: new Date('2026-12-30T08:00:00Z'),
      },
    });
    expect(canvas.asked).toEqual(['/api/v1/users/self', TOKEN_PATH]);
  });

  it("takes a token that never expires, or whose expiry Canvas won't show", async () => {
    canvas.answers[TOKEN_PATH] = { expires_at: null };
    expect(await configure(own)).toMatchObject({ done: { label: H } });
    delete canvas.answers[TOKEN_PATH];
    const answer = await configure(own);
    expect(answer).toMatchObject({ done: { identity: `${H}/user:4242` } });
    expect(answer).not.toHaveProperty('done.expiresAt');
  });

  it('refuses a site the school has not named', async () => {
    const sites = ['https://lms.example.org'];
    expect(await configure(own, { sites })).toEqual({
      error: expect.stringContaining(H),
    });
    expect(canvas.asked).toEqual([]);
    expect(
      await configure(own, { sites: [...sites, CANVAS_URL] }),
    ).toHaveProperty('done');
  });

  it('refuses an address that is no https site, and an empty token', async () => {
    for (const site of [
      'http://canvas.example.edu',
      'localhost',
      '',
      undefined,
    ])
      expect(await configure({ ...own, site })).toHaveProperty('error');
    for (const token of ['', '  ', undefined])
      expect(await configure({ ...own, token })).toHaveProperty('error');
    expect(canvas.asked).toEqual([]);
  });

  it("refuses a token Canvas doesn't take", async () => {
    expect(await configure({ ...own, token: '1~revoked' })).toEqual({
      error: 'Canvas does not take this token.',
    });
  });

  it('takes an address where no Canvas shows the user for no Canvas', async () => {
    for (const answer of [403, 404, { name: 'not a canvas user' }]) {
      canvas.answers['/api/v1/users/self'] = answer;
      expect(await configure(own)).toEqual({
        error: expect.stringContaining('shows the token'),
      });
    }
  });

  it('says so when Canvas fails, without a token in it', async () => {
    canvas.answers['/api/v1/users/self'] = 400;
    const answer = await configure(own);
    expect(answer).toEqual({
      error: expect.stringContaining('did not answer'),
    });
    expect(JSON.stringify(answer)).not.toContain(TOKEN);
  });
});

function recordedTabs() {
  return new FakeCanvas().answers[`${COURSE}/tabs`];
}

describe('canvasSettings', () => {
  it.each([
    'https://school.instructure.com',
    'https://canvas.ok.edu,instructure.com',
  ])('refuses a site under instructure.com: %s', (sites) => {
    expect(canvasSettings.safeParse({ CANVAS_SITES: sites }).success).toBe(
      false,
    );
  });

  it('takes the sites a school names', () => {
    expect(
      canvasSettings.parse({
        CANVAS_SITES: 'canvas.example.edu, https://lms.uni.edu/x',
      }).sites,
    ).toEqual(['https://canvas.example.edu', 'https://lms.uni.edu']);
  });
});
