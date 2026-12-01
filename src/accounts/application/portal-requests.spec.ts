import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { InvalidAddressError, type TakesRequests } from '@app/plugin-sdk';
import { PortalId } from '@app/kernel';
import { IsAdminQuery } from '../../identity/contracts.js';
import {
  AccountsChangedCommand,
  PluginCatalog,
} from '../../plugins/contracts.js';
import { catalogOf, poll } from '../../../test/discovered-plugins.js';
import { FakeBus } from '../../../test/fake-bus.js';
import { NotLinkableError } from '../domain/errors.js';
import { PortalAccountRepository } from '../domain/portal-account.js';
import { PortalLinks, type PortalLink } from '../domain/portal-links.js';
import {
  RequestRepository,
  REQUESTS_PER_PORTAL,
  TooManyRequestsError,
} from '../domain/requests.js';
import {
  InMemoryAccounts,
  InMemoryRequests,
  noTransactions,
} from './accounts.fakes.js';
import { AddressRefusedError } from './errors.js';
import { PortalRequests } from './portal-requests.js';

const GIT = PortalId.parse('git');
const LMS = PortalId.parse('lms');

// takes https://forge.example.org/<owner>/<name>, in any case, as one
const forge: TakesRequests & { poll(): Promise<void> } = {
  poll: async () => {},
  address(input) {
    const match = /^https:\/\/forge\.example\.org\/([\w-]+\/[\w-]+)$/i.exec(
      input.trim(),
    );
    if (!match) throw new InvalidAddressError('no repository of the forge');
    const path = match[1].toLowerCase();
    return {
      externalId: `forge:${path}`,
      name: path,
      url: `https://forge.example.org/${path}`,
    };
  },
};

async function requests(
  links: Record<string, PortalLink> = {
    git: { mode: 'requests', adminsOnly: false },
    lms: { mode: 'token', adminsOnly: false },
  },
) {
  const store = new InMemoryAccounts();
  const queries = new FakeBus([
    [IsAdminQuery, ({ userId }: IsAdminQuery) => userId === 'bo'],
  ]);
  const commands = new FakeBus();
  const module = await Test.createTestingModule({
    imports: [noTransactions()],
    providers: [
      PortalRequests,
      {
        provide: PortalLinks,
        useValue: new PortalLinks(
          new Map(
            Object.entries(links).map(([id, l]) => [PortalId.parse(id), l]),
          ),
        ),
      },
      { provide: PortalAccountRepository, useValue: store },
      { provide: RequestRepository, useValue: new InMemoryRequests(store) },
      {
        provide: PluginCatalog,
        useValue: catalogOf({ polls: [poll('git', forge, ['requests'])] }),
      },
      { provide: QueryBus, useValue: queries.queries },
      { provide: CommandBus, useValue: commands.commands },
    ],
  }).compile();
  await module.init();
  const service = module.get(PortalRequests);
  const changes = () =>
    commands.sent
      .filter((c) => c instanceof AccountsChangedCommand)
      .map((c) => (c as AccountsChangedCommand).change);
  const account = (user: string) => store.rows.get(`${user}:git`)?.account;
  return { service, store, changes, account };
}

describe('PortalRequests', () => {
  it("makes the user a requester's account at their first, and runs it at each", async () => {
    const { service, changes, account } = await requests();

    expect(
      await service.ask('ana', GIT, ' https://Forge.example.org/Ana/Notes '),
    ).toMatchObject({
      externalId: 'forge:ana/notes',
      name: 'ana/notes',
      url: 'https://forge.example.org/ana/notes',
    });
    await service.ask('ana', GIT, 'https://forge.example.org/os/labs');

    const { id, mode, portalUser } = account('ana')!;
    expect({ mode, portalUser }).toEqual({
      mode: 'requests',
      portalUser: 'requester',
    });
    expect(changes()).toEqual([
      { linked: [id], gone: [] },
      { linked: [id], gone: [] },
    ]);
    expect(
      (await service.of('ana', GIT)).map(({ externalId }) => externalId),
    ).toEqual(['forge:ana/notes', 'forge:os/labs']);
    // another user's are theirs alone
    expect(await service.of('bo', GIT)).toEqual([]);
  });

  it('takes one asked for again, in another spelling, as no new one', async () => {
    const { service } = await requests();
    await service.ask('ana', GIT, 'https://forge.example.org/ana/notes');
    await service.ask('ana', GIT, 'https://FORGE.example.org/ANA/notes');

    expect(await service.of('ana', GIT)).toHaveLength(1);
  });

  it("refuses what the connector doesn't take, with its reason, keeping nothing", async () => {
    const { service, store } = await requests();

    await expect(
      service.ask('ana', GIT, 'https://elsewhere.example/x/y'),
    ).rejects.toEqual(new AddressRefusedError('no repository of the forge'));
    expect(store.rows.size).toBe(0);
  });

  it('refuses one past as many as a user may ask for', async () => {
    const { service } = await requests();
    for (let n = 0; n < REQUESTS_PER_PORTAL; n++)
      await service.ask('ana', GIT, `https://forge.example.org/ana/r${n}`);

    await expect(
      service.ask('ana', GIT, 'https://forge.example.org/ana/one-more'),
    ).rejects.toBeInstanceOf(TooManyRequestsError);
    await service.ask('ana', GIT, 'https://forge.example.org/ana/r3');
  });

  it('drops one, running the account, and the account with the last', async () => {
    const { service, changes, account } = await requests();
    await service.ask('ana', GIT, 'https://forge.example.org/ana/notes');
    await service.ask('ana', GIT, 'https://forge.example.org/os/labs');
    const { id } = account('ana')!;

    await service.drop('ana', GIT, 'forge:ana/notes');
    await service.drop('ana', GIT, 'forge:never/asked');
    expect(changes().slice(2)).toEqual([{ linked: [id] }]);
    await service.drop('ana', GIT, 'forge:os/labs');

    expect(changes().slice(3)).toEqual([{ gone: [id] }]);
    expect(account('ana')).toBeUndefined();
    expect(await service.of('ana', GIT)).toEqual([]);
  });

  it("takes requests only of a portal linked by them, and of admins' alone only from admins", async () => {
    const { service } = await requests({
      git: { mode: 'requests', adminsOnly: true },
      lms: { mode: 'token', adminsOnly: false },
    });

    await expect(
      service.ask('ana', GIT, 'https://forge.example.org/ana/notes'),
    ).rejects.toBeInstanceOf(NotLinkableError);
    await expect(service.of('ana', LMS)).rejects.toBeInstanceOf(
      NotLinkableError,
    );
    await service.ask('bo', GIT, 'https://forge.example.org/bo/notes');
  });
});
