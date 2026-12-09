import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { toJson } from '@bufbuild/protobuf';
import { ManifestSchema } from '@app/connector-kit';
import { describe as describeConnector } from '@app/plugin-sdk';
import { EventBus } from '@nestjs/cqrs';
import { http, HttpResponse } from 'msw';
import { CanvasConnector, CanvasModule } from '@app/plugins/canvas';
import { RETRY } from '@app/plugins/canvas/canvas-api.js';
import {
  CANVAS_URL,
  FakeCanvas,
  refusal,
  TOKEN,
} from '@app/plugins/canvas/canvas.fakes.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { SecretsVault } from '../src/connections/domain/secrets-vault.js';
import { BuiltinRunners } from '../src/runs/application/ports.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { RunRequestedEvent } from '../src/connections/contracts.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { accounts } from './accounts.js';
import { bootApp } from './app.js';
import { sha256 } from './sha256.js';

// no DNS in a spec (its own spec checks the CNAMEs)
vi.mock('@app/plugins/canvas/instructure.js', () => ({
  hostedByInstructure: vi.fn(async () => false),
}));

const COURSE = '/api/v1/courses/101';

// The canvas plugin as the hub runs it, against a made-up Canvas: found by
// its decorator, its manifest read by the hub, a person connecting through
// the routes, a run on the queue written by the real run writer (Complete,
// Fail, the leases on content), and what the catalog then holds. What the
// connector reads of Canvas is its unit specs'.
describe('canvas', { timeout: 40_000 }, () => {
  let app: INestApplication;
  const canvas = new FakeCanvas();
  const mails: Mail[] = [];
  const { signUp, userId } = accounts(() => app, mails);
  const db = () => app.get(PrismaService);
  let n = 0;

  // a source that answers slowly would make this spec slow: its retries run
  // at once
  const delay = RETRY.delayFactor;

  beforeAll(async () => {
    RETRY.delayFactor = 1;
    // the app's other connections (postgres, redis) aren't HTTP; the
    // tests' own requests would be
    canvas.server.listen({ onUnhandledFrame: 'bypass' });
    vi.stubEnv('CONNECTION_SECRETS', `1:${randomBytes(32).toString('base64')}`);
    app = await bootApp({ mails, imports: [CanvasModule] });
    await signUp('canvas-ana@uni.test');
    await db().connector.upsert({
      where: { id: 'canvas' },
      create: {
        id: 'canvas',
        transport: 'builtin',
        trust: 'trusted',
        manifest: toJson(
          ManifestSchema,
          describeConnector(app.get(CanvasConnector)),
        ) as Prisma.InputJsonValue,
      },
      update: {},
    });
  });

  beforeEach(() => {
    canvas.reset();
  });

  afterEach(() => canvas.server.resetHandlers());

  afterAll(async () => {
    await app.close();
    canvas.server.close();
    vi.unstubAllEnvs();
    RETRY.delayFactor = delay;
  });

  // A connection of the person's own, of a new account of Canvas each time,
  // written as the hub writes one the connector's Configure settled (the
  // hub's Configure finds only the hub's own @BuiltinConnector: an sdk
  // connector is run, and configured by its own spec): its secrets sealed
  // by the real vault.
  async function connect(token = TOKEN) {
    const user = await userId('canvas-ana@uni.test');
    const id = randomUUID();
    const settings = { site: CANVAS_URL };
    await db().connection.create({
      data: {
        id,
        connectorId: 'canvas',
        kind: 'account',
        ownerType: 'user',
        ownerId: user,
        label: `Canvas ${id}`,
        settings,
        identity: `canvas.example.edu/${4200 + ++n}`,
        space: 'canvas',
        secret: {
          create: {
            sealed: app.get(SecretsVault).seal(
              { secrets: { token }, settings },
              {
                connectionId: id,
                owner: { type: 'user', id: user },
                connectorId: 'canvas',
              },
            ),
          },
        },
      },
    });
    return { id };
  }

  // asks for a run and waits for it to be over
  async function sync(id: string) {
    const before = await db().run.count({ where: { connectionId: id } });
    app.get(EventBus).publish(new RunRequestedEvent(id, 'manual'));
    return vi.waitFor(
      async () => {
        const runs = await db().run.findMany({
          where: { connectionId: id },
          orderBy: { createdAt: 'desc' },
        });
        expect(runs.length).toBeGreaterThan(before);
        // a run that failed for the source being away is queued again for
        // later: it is over as far as this run's work goes
        const over = (r: (typeof runs)[number]) =>
          !['queued', 'running'].includes(r.status) || r.retryAfter !== null;
        expect(runs.every(over)).toBe(true);
        return runs[0];
      },
      { timeout: 25_000, interval: 200 },
    );
  }

  // the keys the connection's own view holds, as the catalog has them
  async function view(id: string) {
    const links = await db().link.findMany({
      where: { connectionId: id },
      include: { item: true, contentRef: true },
    });
    return new Map(
      links.map((l) => [l.item.key.split('/').slice(1).join('/'), l]),
    );
  }

  it('finds the connector by its decorator, its manifest checked as the hub reads it', () => {
    const found = app.get(BuiltinRunners, { strict: false }).find('canvas');
    expect(found).toBeInstanceOf(CanvasConnector);
    expect(describeConnector(found!)).toMatchObject({
      connector: 'canvas',
      topType: 'course',
    });
  });

  it('reads the course as a tree into the catalog, with the bytes of its files', async () => {
    const { id } = await connect();
    const run = await sync(id);
    expect(run.status).toBe('succeeded');

    const links = await view(id);
    expect([...links.keys()].sort()).toEqual(
      expect.arrayContaining([
        'course:101',
        'course:101/tab:files',
        'course:101/tab:modules',
        'topic:701',
        'page:801',
        'assignment:901',
        'file:3001',
        'file:3002',
        'file:3003',
      ]),
    );
    expect(links.get('course:101')).toMatchObject({
      type: 'course',
      title: 'Operating Systems',
    });
    const file = links.get('file:3001')!;
    expect(file.contentRef?.hash).toBe(sha256('%PDF lecture one'));
    const parent = await db().item.findUnique({
      where: { id: file.parentId! },
    });
    expect(parent?.key.endsWith('course:101/tab:files')).toBe(true);
  });

  it('closes an assignment Canvas no longer lists', async () => {
    const { id } = await connect();
    await sync(id);
    expect((await view(id)).has('assignment:901')).toBe(true);

    const all = canvas.answers[`${COURSE}/assignments`] as { id: number }[];
    canvas.answers[`${COURSE}/assignments`] = all.filter((a) => a.id !== 901);
    expect((await sync(id)).status).toBe('succeeded');

    const links = await view(id);
    expect(links.has('assignment:901')).toBe(false);
    expect(links.has('assignment:902')).toBe(true);
    expect(links.has('course:101')).toBe(true);
  });

  it('keeps access to all of it while Canvas is down', async () => {
    const { id } = await connect();
    await sync(id);
    const before = [...(await view(id)).keys()].sort();

    canvas.answers['/api/v1/courses'] = 503;
    await sync(id);
    expect([...(await view(id)).keys()].sort()).toEqual(before);

    // and one tab of the course alone
    canvas.reset();
    canvas.answers[`${COURSE}/assignments`] = 503;
    await sync(id);
    expect([...(await view(id)).keys()].sort()).toEqual(before);
  });

  it('keeps what modules link to when Canvas is away for one of them', async () => {
    canvas.answers[`${COURSE}/tabs`] = [{ id: 'modules' }];
    const { id } = await connect();
    await sync(id);
    expect((await view(id)).has('page:801')).toBe(true);

    canvas.answers[`${COURSE}/pages/syllabus`] = 503;
    await sync(id);
    expect((await view(id)).has('page:801')).toBe(true);
  });

  it('lets the next run fetch a file whose download failed', async () => {
    // a new version of the file, whose bytes the hub has not
    const updated = new Date().toISOString();
    for (const path of [`${COURSE}/files`, `${COURSE}/files/3001`]) {
      const answer = canvas.answers[path] as
        { id: number; updated_at: string }[] | { updated_at: string };
      for (const file of Array.isArray(answer) ? answer : [answer])
        if (!('id' in file) || file.id === 3001) file.updated_at = updated;
    }
    canvas.server.use(
      http.get(`${CANVAS_URL}/files/3001/download`, () => refusal(404)),
    );
    const { id } = await connect();
    await sync(id);
    // its own failure alone: the others went through, and the failed one is
    // not held by the lease it took
    expect(
      (await view(id)).get('file:3001')?.contentRef?.hash ?? null,
    ).toBeNull();
    expect((await view(id)).has('file:3002')).toBe(true);

    canvas.server.resetHandlers();
    await sync(id);
    expect((await view(id)).get('file:3001')?.contentRef?.hash).toBe(
      sha256('%PDF lecture one'),
    );
  });

  it('refuses a token Canvas does not take when it is configured', async () => {
    const asked = new AbortController().signal;
    expect(
      await app.get(CanvasConnector).configure(
        {
          kind: 'account',
          step: '',
          answers: { site: CANVAS_URL, token: '1~revoked' },
        } as never,
        asked,
      ),
    ).toEqual({ error: 'Canvas does not take this token.' });
  });

  it('rejects the connection when Canvas stops taking its token, keeping what it read', async () => {
    const { id } = await connect();
    await sync(id);
    const before = [...(await view(id)).keys()].sort();

    canvas.server.use(
      http.get(`${CANVAS_URL}/api/v1/courses`, () =>
        HttpResponse.json(
          { errors: [{ message: 'Invalid access token.' }] },
          {
            status: 401,
            headers: { 'www-authenticate': 'Bearer realm="canvas-lms"' },
          },
        ),
      ),
    );
    await sync(id);

    expect(
      (await db().connection.findUniqueOrThrow({ where: { id } })).status,
    ).toBe('rejected');
    expect([...(await view(id)).keys()].sort()).toEqual(before);
  });
});
