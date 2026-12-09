import type { ConnectsSource } from '../connector.js';
import { SourceForbiddenError, SourceNotFoundError } from '../errors.js';
import { fakeHubDriver, writerCases } from './cases.js';
import { FakeHub } from './fake-hub.js';

describe('FakeHub', () => {
  describe('writes a run as the hub does', () => {
    it.each(writerCases.map((c) => [c.name, c] as const))('%s', (_, c) =>
      c.run(fakeHubDriver()),
    );
  });
});

const MINUTE = 60_000;

describe('FakeHub run queue', () => {
  const setup = () => {
    const hub = new FakeHub({ maxAttempts: 2 }).connector('notes').user('u');
    const id = hub.connect({ connector: 'notes', owner: { user: 'u' } });
    return { hub, id };
  };

  it('keeps one queued or leased run per connection', () => {
    const { hub, id } = setup();
    const first = hub.enqueue(id);
    expect(hub.enqueue(id)).toBe(first);
    const grant = hub.nextRun('notes')!;
    expect(grant.runId).toBe(first);
    expect(hub.enqueue(id)).toBe(first);
    expect(() => hub.openRun(id)).toThrow(/is going/);
    expect(hub.nextRun('other')).toBeNull();
  });

  it('gives a run whose lease ran out again, with a new token, and fails it after the last attempt', async () => {
    const { hub, id } = setup();
    hub.enqueue(id);
    const first = hub.nextRun('notes')!;
    hub.advance(11 * MINUTE);
    const second = hub.nextRun('notes')!;
    expect(second.runId).toBe(first.runId);
    await expect(hub.port(first.token).complete('')).rejects.toMatchObject({
      reason: 'RUN_LOST',
    });
    hub.advance(11 * MINUTE);
    expect(hub.nextRun('notes')).toBeNull();
    expect(hub.run(first.runId)).toMatchObject({
      status: 'failed',
      attempt: 2,
    });
  });

  it('renews a lease with every call of its run', async () => {
    const { hub, id } = setup();
    const grant = hub.openRun(id);
    const port = hub.port(grant.token);
    for (let i = 0; i < 3; i++) {
      hub.advance(8 * MINUTE);
      await port.complete('');
    }
    await port.finish({ state: { done: true }, partial: false });
    expect(hub.run(grant.runId).status).toBe('succeeded');
    expect(hub.connection(id).state).toEqual({ done: true });
  });

  it('holds back a run the source asked to wait for', async () => {
    const { hub, id } = setup();
    const port = hub.port(hub.openRun(id).token);
    await port.fail({ scope: '', kind: 'rate_limited', retryAfter: 120 });
    await port.finish({ state: null, partial: true });
    hub.enqueue(id);
    expect(hub.nextRun('notes')).toBeNull();
    hub.advance(2 * MINUTE);
    expect(hub.nextRun('notes')).not.toBeNull();
  });

  it('refuses the finish of a run whose state moved on', async () => {
    const { hub, id } = setup();
    const port = hub.port(hub.openRun(id).token);
    await expect(
      port.finish({ state: 1, expected: 'not the hash', partial: false }),
    ).rejects.toMatchObject({ reason: 'RUN_LOST' });
  });
});

describe('FakeHub access rule', () => {
  async function seeded() {
    const hub = new FakeHub()
      .connector('wiki')
      .user('owner')
      .user('member')
      .user('outsider')
      .user('admin', { admin: true })
      .user('banned', { banned: true })
      .group('ftn', ['member', 'banned']);
    const own = hub.connect({ connector: 'wiki', owner: { user: 'owner' } });
    const shared = hub.connect({ connector: 'wiki', owner: { group: 'ftn' } });
    const write = async (id: string, key: string) => {
      const port = hub.port(hub.openRun(id).token);
      await port.upsert([
        { key, type: 'course' },
        { key: `${key}/f`, parent: key, type: 'file' },
      ]);
      await port.finish({ state: null, partial: false });
    };
    await write(own, 'mine');
    await write(shared, 'ours');
    return { hub, own, shared };
  }

  const keys = (hub: FakeHub, user: string) => hub.view(user).map((t) => t.key);

  it('shows a person what their own and their groups’ connections link', async () => {
    const { hub } = await seeded();
    expect(keys(hub, 'owner')).toEqual(['mine', 'mine/f']);
    expect(keys(hub, 'member')).toEqual(['ours', 'ours/f']);
    expect(keys(hub, 'outsider')).toEqual([]);
    expect(keys(hub, 'admin')).toEqual(['mine', 'mine/f', 'ours', 'ours/f']);
    expect(keys(hub, 'banned')).toEqual([]);
  });

  it('acts on leaving a group at once', async () => {
    const { hub } = await seeded();
    hub.leave('ftn', 'member');
    expect(keys(hub, 'member')).toEqual([]);
  });

  it('grants a top thing through group connections only', async () => {
    const { hub } = await seeded();
    hub.grant('outsider', 'wiki', 'ours').grant('outsider', 'wiki', 'mine');
    expect(keys(hub, 'outsider')).toEqual(['ours', 'ours/f']);
  });

  it('shows nothing of a rejected or expired connection', async () => {
    const { hub, own, shared } = await seeded();
    const port = hub.port(hub.openRun(own).token);
    await port.fail({ scope: '', kind: 'auth' });
    expect(keys(hub, 'owner')).toEqual([]);
    const next = hub.port(hub.openRun(shared).token);
    await next.finish({
      state: null,
      partial: true,
      facts: { tokenExpiresAt: new Date(hub.now + MINUTE) },
    });
    expect(keys(hub, 'member')).toEqual(['ours', 'ours/f']);
    hub.advance(2 * MINUTE);
    expect(keys(hub, 'member')).toEqual([]);
  });

  it('gives bytes only through a link the person sees', async () => {
    const hub = new FakeHub().connector('wiki').user('a').user('b');
    const a = hub.connect({ connector: 'wiki', owner: { user: 'a' } });
    hub.connect({ connector: 'wiki', owner: { user: 'b' } });
    const port = hub.port(hub.openRun(a).token);
    await port.upsert([{ key: 'k', type: 'course', contentId: 'id' }]);
    await port.putBlob('id', Buffer.from('secret'));
    await port.finish({ state: null, partial: false });
    expect(hub.bytes('a', 'k')?.toString()).toBe('secret');
    expect(hub.bytes('b', 'k')).toBeNull();
    expect(hub.hashes('b').size).toBe(0);
  });

  it('drops a deleted connection’s links', async () => {
    const { hub, own } = await seeded();
    hub.disconnect(own);
    expect(keys(hub, 'owner')).toEqual([]);
  });
});

describe('FakeHub limits', () => {
  it('holds a personal connector to its quotas, and anyone to the size of one content', async () => {
    const hub = new FakeHub({
      personalMaxItems: 2,
      personalMaxBytes: 4,
      maxContentBytes: 8,
    })
      .connector('mine', { trust: 'personal' })
      .connector('wiki')
      .user('u');
    const own = hub.connect({ connector: 'mine', owner: { user: 'u' } });
    const port = hub.port(hub.openRun(own).token);
    await port.upsert([
      { key: 'a', type: 'course' },
      { key: 'b', type: 'course' },
    ]);
    await expect(
      port.upsert([{ key: 'c', type: 'course' }]),
    ).rejects.toMatchObject({ reason: 'QUOTA' });
    await port.putBlob('x', Buffer.from('1234'));
    await expect(port.putBlob('y', Buffer.from('5'))).rejects.toMatchObject({
      reason: 'QUOTA',
    });
    const wiki = hub.connect({ connector: 'wiki', owner: { user: 'u' } });
    const other = hub.port(hub.openRun(wiki).token);
    await expect(
      other.putBlob('z', Buffer.from('123456789')),
    ).rejects.toMatchObject({ reason: 'CONTENT_TOO_LARGE' });
    expect(() =>
      hub.connect({ connector: 'mine', owner: { group: 'all' } }),
    ).toThrow(/person only/);
  });
});

describe('FakeHub runs the sdk', () => {
  // a course c1 with files f1 and f2; on a second run f2 has a new version
  // whose download fails as `refusal` says
  const course = (refusal?: () => Error): ConnectsSource => ({
    configure: vi.fn(),
    async sync(run) {
      await run.scope('', async () => {
        await run.upsert({ key: 'c1', type: 'course' });
        await run.scope('c1', () =>
          run.contents(
            [
              { key: 'f1', parent: 'c1', type: 'file', contentId: 'f1@1' },
              {
                key: 'f2',
                parent: 'c1',
                type: 'file',
                contentId: refusal ? 'f2@2' : 'f2@1',
              },
            ],
            async (item) => {
              if (refusal && item.key === 'f2') throw refusal();
              return Buffer.from(item.key);
            },
          ),
        );
      });
    },
  });
  const keys = (hub: FakeHub) => hub.view('u').map((t) => t.key);

  it.each([
    ['not_found', () => new SourceNotFoundError('deleted')],
    ['forbidden', () => new SourceForbiddenError('locked')],
  ])(
    "keeps a course's other files when one download is %s",
    async (_, refusal) => {
      for (const trust of ['trusted', 'personal'] as const) {
        const hub = new FakeHub().connector('notes', { trust }).user('u');
        const id = hub.connect({ connector: 'notes', owner: { user: 'u' } });
        await hub.sync(course(), id);
        expect(keys(hub)).toEqual(['c1', 'f1', 'f2']);
        const run = await hub.sync(course(refusal), id);
        expect(run.status).toBe('succeeded');
        const view = hub.view('u');
        expect(view.map((t) => t.key)).toEqual(
          trust === 'trusted' ? ['c1', 'f1'] : ['c1', 'f1', 'f2'],
        );
        expect(view.find((t) => t.key === 'f2')?.contentId).toBeUndefined();
        expect(hub.bytes('u', 'f1')?.toString()).toBe('f1');
      }
    },
  );

  it('keeps access when a stray not_found or forbidden escapes the sync', async () => {
    for (const error of [
      new SourceNotFoundError('a side endpoint'),
      new SourceForbiddenError('a profile'),
    ]) {
      const hub = new FakeHub().connector('notes').user('u');
      const id = hub.connect({ connector: 'notes', owner: { user: 'u' } });
      await hub.sync(course(), id);
      const stray: ConnectsSource = {
        configure: vi.fn(),
        async sync(run) {
          await run.upsert({ key: 'c1', type: 'course' });
          throw error;
        },
      };
      const run = await hub.sync(stray, id);
      expect(run.status).toBe('partial');
      expect(run.fails).toMatchObject([{ scope: '', kind: 'down' }]);
      expect(keys(hub)).toEqual(['c1', 'f1', 'f2']);
    }
  });

  it('finishes a run whose connector edited its state in place', async () => {
    const hub = new FakeHub().connector('notes').user('u');
    const id = hub.connect({
      connector: 'notes',
      owner: { user: 'u' },
      state: { n: 1 },
    });
    const run = await hub.sync(
      {
        configure: vi.fn(),
        async sync(r) {
          (r.state as { n: number }).n = 2;
        },
      },
      id,
    );
    expect(run.status).toBe('succeeded');
    expect(hub.connection(id).state).toEqual({ n: 2 });
  });
});
