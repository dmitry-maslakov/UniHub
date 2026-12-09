import { builtin, done, setup } from './connections.fakes.js';
import { groupConnectionsView } from './views.js';

// a wiki group ftn's admin root made, with settings only admins see
async function world() {
  const t = setup([builtin('canvas')], {
    answer: () =>
      done({
        label: 'FTN wiki',
        settings: { site: 'https://wiki.internal.example', account: 'svc' },
        secrets: { token: 't' },
      }),
    admins: ['root'],
    members: { ana: ['ftn'] },
  });
  const wiki = (
    await t.configure.forGroup('root', 'ftn', 'canvas', 'wiki', { answers: {} })
  ).connection!;
  return { t, wiki };
}

describe('groupConnectionsView', () => {
  it("lists a member's group connections without their settings or owner", async () => {
    const { t, wiki } = await world();
    await t.subscribing.subscribe('ana', wiki.id);

    const listed = groupConnectionsView(await t.owned.accessible('ana'));
    expect(listed).toEqual([
      {
        id: wiki.id,
        connector: 'canvas',
        kind: 'wiki',
        label: 'FTN wiki',
        status: 'active',
        subscribed: true,
      },
    ]);
    for (const c of listed) {
      expect(c).not.toHaveProperty('settings');
      expect(c).not.toHaveProperty('owner');
    }
  });
});
