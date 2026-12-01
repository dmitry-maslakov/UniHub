import { Injectable, Module, type INestApplication } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  InvalidAddressError,
  PollConnector,
  type PollsPortal,
  type TakesRequests,
} from '@app/plugin-sdk';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import {
  AccountRunQuery,
  PortalReadersQuery,
} from '../src/plugins/contracts.js';
import { accounts } from './accounts.js';
import { bootApp } from './app.js';

// Requests as the app wires them: the routes, their schema and limit, the
// 422 and 409, the account made with no credential, what a run of it gets
// and whose runs the portal's are. What a requester may ask for, and when
// its account comes and goes, are checked on fakes (portal-requests.spec,
// requests.spec), and how the git connector reads a repository on its own
// (libs/plugins/git).

const REPO = 'https://forge.example.org/ftn/os-labs';

// a forge's repositories: https://forge.example.org/<owner>/<name>
@PollConnector({ portal: 'repos', schedule: '0 0 1 1 *', links: ['requests'] })
@Injectable()
class Forge implements PollsPortal, TakesRequests {
  async poll() {}

  address(input: string) {
    const match = /^https:\/\/forge\.example\.org\/([\w-]+\/[\w-]+)$/i.exec(
      input,
    );
    if (!match) throw new InvalidAddressError('no repository of the forge');
    const url = `https://forge.example.org/${match[1].toLowerCase()}`;
    return { externalId: url, name: match[1].toLowerCase(), url };
  }
}

@Module({ providers: [Forge] })
class ForgeModule {}

describe('requests', { timeout: 20_000 }, () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const mails: Mail[] = [];
  const { http, signUp, userId } = accounts(() => app, mails);
  const path = (portal = 'repos') => `/api/me/requests/${portal}`;

  beforeAll(async () => {
    vi.stubEnv('PORTAL_LINKS', 'repos=requests');
    vi.stubEnv('PORTAL_LABELS', 'repos=Repositories');
    app = await bootApp({ mails, imports: [ForgeModule] });
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it("asks for a course by its address, lists it, and runs the user's own account for it", async () => {
    const ana = await signUp('ana@requests.test');
    const ask = (address: unknown) =>
      http().post(path()).set('cookie', ana).send({ address });

    const { body } = await ask(
      ' https://Forge.example.org/FTN/OS-Labs ',
    ).expect(201);
    expect(body).toMatchObject({
      externalId: REPO,
      name: 'ftn/os-labs',
      url: REPO,
      createdAt: expect.any(String),
    });
    await ask(REPO).expect(201);
    expect(
      (await http().get(path()).set('cookie', ana).expect(200)).body,
    ).toEqual([body]);

    const account = await prisma.portalAccount.findFirstOrThrow({
      where: { userId: await userId('ana@requests.test') },
      include: { credential: true },
    });
    expect(account).toMatchObject({ mode: 'requests', credential: null });
    const queries = app.get(QueryBus);
    expect(await queries.execute(new AccountRunQuery(account.id))).toEqual({
      kind: 'requests',
      requested: [REPO],
      instance: '',
    });
    expect(
      await queries.execute(new PortalReadersQuery(account.portal as never)),
    ).toEqual({ shared: false, accounts: [account.id] });
    expect(
      (await http().get('/api/me/portals').set('cookie', ana).expect(200)).body,
    ).toContainEqual(
      expect.objectContaining({
        portal: 'repos',
        label: 'Repositories',
        mode: 'requests',
        linked: true,
      }),
    );
  });

  it('refuses an address the connector takes no course of, and a portal that takes no requests', async () => {
    const bo = await signUp('bo@requests.test');

    const refused = await http()
      .post(path())
      .set('cookie', bo)
      .send({ address: 'https://elsewhere.example/x/y' })
      .expect(422);
    expect(refused.body).toMatchObject({ code: 'ADDRESS_REFUSED' });
    await http().post(path()).set('cookie', bo).send({}).expect(400);
    await http()
      .post(path('nowhere'))
      .set('cookie', bo)
      .send({ address: REPO })
      .expect(404);
    expect(
      await prisma.portalAccount.count({
        where: { portal: 'repos', userId: await userId('bo@requests.test') },
      }),
    ).toBe(0);
  });

  it('drops a course, and the account with the last', async () => {
    const cy = await signUp('cy@requests.test');
    await http()
      .post(path())
      .set('cookie', cy)
      .send({ address: REPO })
      .expect(201);
    const other = 'https://forge.example.org/ftn/net';
    await http()
      .post(path())
      .set('cookie', cy)
      .send({ address: other })
      .expect(201);
    const where = { userId: await userId('cy@requests.test') };

    await http()
      .delete(`${path()}/${encodeURIComponent(REPO)}`)
      .set('cookie', cy)
      .expect(204);
    expect(
      (await http().get(path()).set('cookie', cy).expect(200)).body,
    ).toEqual([expect.objectContaining({ externalId: other })]);
    await http()
      .delete(`${path()}/${encodeURIComponent(other)}`)
      .set('cookie', cy)
      .expect(204);
    expect(await prisma.portalAccount.count({ where })).toBe(0);
    expect(await prisma.requestedCourse.count()).toBeGreaterThan(0);
  });

  it('makes one account of two first requests at once', async () => {
    const di = await signUp('di@requests.test');
    const ask = (address: string) =>
      http().post(path()).set('cookie', di).send({ address });

    await Promise.all([
      ask('https://forge.example.org/di/one').expect(201),
      ask('https://forge.example.org/di/two').expect(201),
    ]);
    const where = { userId: await userId('di@requests.test') };
    const [account] = await prisma.portalAccount.findMany({ where });
    expect(await prisma.portalAccount.count({ where })).toBe(1);
    expect(
      await prisma.requestedCourse.count({ where: { accountId: account.id } }),
    ).toBe(2);
  });
});
