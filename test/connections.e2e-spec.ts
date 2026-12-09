import { Injectable, Module, type INestApplication } from '@nestjs/common';
import { create } from '@bufbuild/protobuf';
import {
  ConfigureDoneSchema,
  ConfigureResponseSchema,
  FieldSchema,
  FieldType,
  FormSchema,
  parseManifest,
  type ConfigureRequest,
} from '@app/connector-kit';
import { BuiltinConnector } from '../src/connections/contracts.js';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { accounts } from './accounts.js';
import { bootApp } from './app.js';

// A built-in connector of two steps: a login, then its password; the
// connection it settles keeps the password secret and names the login as
// the account of the source.
@BuiltinConnector()
@Injectable()
class SchoolConnector {
  describe() {
    return parseManifest({
      connector: 'school',
      title: 'School',
      topType: 'course',
      initiator: 'RUN_INITIATOR_HUB',
      delivery: 'DELIVERY_PULL',
      kinds: [
        {
          id: 'account',
          title: 'Your account',
          stepped: true,
          fields: [{ key: 'login', label: 'Login', type: 'FIELD_TYPE_TEXT' }],
        },
      ],
    });
  }

  async configure({ step, answersJson }: ConfigureRequest) {
    const answers = JSON.parse(answersJson) as Record<string, string>;
    if (step !== 'password')
      return create(ConfigureResponseSchema, {
        next: {
          case: 'form',
          value: create(FormSchema, {
            step: 'password',
            title: 'Your password',
            fields: [
              create(FieldSchema, {
                key: 'password',
                label: 'Password',
                type: FieldType.TEXT,
                secret: true,
                required: true,
              }),
            ],
          }),
        },
      });
    return create(ConfigureResponseSchema, {
      next: {
        case: 'done',
        value: create(ConfigureDoneSchema, {
          label: `School (${answers.login})`,
          settingsJson: JSON.stringify({ login: answers.login }),
          secretsJson: JSON.stringify({ password: answers.password }),
          identity: answers.login,
        }),
      },
    });
  }
}

@Module({ providers: [SchoolConnector] })
class SchoolModule {}

// Connections through the routes, with a built-in connector found in
// process: configured step by step, never read back with their secrets,
// one per owner and account, and gone with all that was read through them.
// The rules themselves are the use cases' specs'.
describe('connections', { timeout: 20_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signUp, userId } = accounts(() => app, mails);
  const db = () => app.get(PrismaService);
  let ana: string;
  let bob: string;

  const configure = (cookie: string, body: object) =>
    http()
      .post('/api/me/connections/configure')
      .set('cookie', cookie)
      .send({ connector: 'school', kind: 'account', ...body });
  // both steps, the answers of each
  const connect = async (cookie: string, login: string) => {
    await configure(cookie, { answers: { login } }).expect(200);
    return configure(cookie, {
      step: 'password',
      answers: { login, password: `pw of ${login}` },
    });
  };

  beforeAll(async () => {
    app = await bootApp({ mails, imports: [SchoolModule] });
    ana = await signUp('connections-ana@uni.test');
    bob = await signUp('connections-bob@uni.test');
  });

  afterAll(() => app.close());

  it('lists the built-in connector with its first fields', async () => {
    const { body } = await http()
      .get('/api/connectors')
      .set('cookie', ana)
      .expect(200);
    expect(body).toContainEqual(
      expect.objectContaining({
        id: 'school',
        title: 'School',
        personal: false,
        kinds: [
          expect.objectContaining({
            id: 'account',
            multiple: false,
            stepped: true,
            fields: [expect.objectContaining({ key: 'login', secret: false })],
          }),
        ],
      }),
    );
  });

  it('configures a connection step by step, never reading its secrets back', async () => {
    const first = await configure(ana, { answers: { login: 'ana' } }).expect(
      200,
    );
    expect(first.body).toMatchObject({
      connection: null,
      form: {
        step: 'password',
        fields: [{ key: 'password', secret: true }],
      },
    });

    const second = await connect(ana, 'ana');
    expect(second.status).toBe(200);
    const made = second.body.connection;
    expect(made).toMatchObject({
      connector: 'school',
      kind: 'account',
      label: 'School (ana)',
      owner: { type: 'user', id: await userId('connections-ana@uni.test') },
      settings: { login: 'ana' },
      status: 'active',
    });

    const { body, text } = await http()
      .get('/api/me/connections')
      .set('cookie', ana)
      .expect(200);
    expect(body).toEqual([expect.objectContaining({ id: made.id })]);
    expect(text).not.toContain('pw of ana');
    expect(second.text).not.toContain('pw of ana');
    expect(
      await db().connectionSecret.findUnique({
        where: { connectionId: made.id },
      }),
    ).not.toBeNull();
  });

  it('configures the same account again in place, another as a conflict', async () => {
    const [kept] = (
      await http().get('/api/me/connections').set('cookie', ana).expect(200)
    ).body as { id: string }[];

    const again = await connect(ana, 'ana');
    expect(again.status).toBe(200);
    expect(again.body.connection.id).toBe(kept.id);

    const other = await connect(ana, 'ana.second');
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject({ code: 'ONE_PER_OWNER' });
    expect(
      (await http().get('/api/me/connections').set('cookie', ana)).body,
    ).toHaveLength(1);
  });

  it("is no connection of anyone else's", async () => {
    const [{ id }] = (
      await http().get('/api/me/connections').set('cookie', ana).expect(200)
    ).body as { id: string }[];

    await http()
      .delete(`/api/me/connections/${id}`)
      .set('cookie', bob)
      .expect(404);
    await http()
      .post(`/api/me/connections/${id}/configure`)
      .set('cookie', bob)
      .send({ answers: {} })
      .expect(404);
    expect(
      (await http().get('/api/me/connections').set('cookie', bob).expect(200))
        .body,
    ).toEqual([]);
    expect(await db().connection.findUnique({ where: { id } })).not.toBeNull();
  });

  it('goes with its secrets and all that was read through it', async () => {
    const [{ id }] = (
      await http().get('/api/me/connections').set('cookie', ana).expect(200)
    ).body as { id: string }[];
    const item = await db().item.create({
      data: { space: 'school', key: 'connections-course' },
    });
    const set = await db().itemSet.create({
      data: { space: 'school', key: 'connections-set' },
    });
    await db().link.create({
      data: {
        itemId: item.id,
        connectionId: id,
        type: 'course',
        title: 'A course',
        confirmedAt: new Date(),
      },
    });
    await db().connectionSet.create({
      data: { connectionId: id, setId: set.id, confirmedAt: new Date() },
    });
    await db().subscription.create({
      data: {
        userId: await userId('connections-bob@uni.test'),
        connectionId: id,
      },
    });
    // its first run, queued when it was made
    expect(await db().run.count({ where: { connectionId: id } })).toBe(1);

    await http()
      .delete(`/api/me/connections/${id}`)
      .set('cookie', ana)
      .expect(204);

    const where = { where: { connectionId: id } };
    expect(await db().connection.findUnique({ where: { id } })).toBeNull();
    expect(await db().connectionSecret.count(where)).toBe(0);
    expect(await db().link.count(where)).toBe(0);
    expect(await db().connectionSet.count(where)).toBe(0);
    expect(await db().subscription.count(where)).toBe(0);
    expect(await db().run.count(where)).toBe(0);
    // what it read stays for the others who read it; nothing else goes
    expect(
      await db().item.findUnique({ where: { id: item.id } }),
    ).not.toBeNull();
    await http()
      .delete(`/api/me/connections/${id}`)
      .set('cookie', ana)
      .expect(404);
  });
});
