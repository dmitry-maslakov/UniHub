import { QueryBus } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { ClsModule } from 'nestjs-cls';
import {
  ClsPluginTransactional,
  NoOpTransactionalAdapter,
} from '@nestjs-cls/transactional';
import { NO_INSTANCE, type Instance, type PortalId } from '@app/kernel';
import {
  ListPortalCatalogQuery,
  type CatalogCourseDto,
} from '../../catalog/contracts.js';
import { FakeBus } from '../../../test/fake-bus.js';
import {
  CredentialVault,
  type SealedCredential,
  type SealedFor,
} from '../domain/credential-vault.js';
import { HiddenCourseRepository } from '../domain/hidden-courses.js';
import { UnreadableCredentialError } from '../domain/errors.js';
import { PickRepository } from '../domain/picks.js';
import {
  PortalAccount,
  PortalAccountRepository,
  type PortalAccountState,
} from '../domain/portal-account.js';
import { PortalLinks } from '../domain/portal-links.js';
import { RequestRepository, type Request } from '../domain/requests.js';
import { HiddenCourses } from './hidden-courses.js';
import { PortalPicks } from './portal-picks.js';

// In-memory ports for the application's unit tests.

// each user's accounts by "user:portal", as last saved, with what sealed
// their credential
export class InMemoryAccounts extends PortalAccountRepository {
  readonly rows = new Map<
    string,
    { account: PortalAccountState; sealed: string | null }
  >();

  async find(userId: string, portal: PortalId) {
    const row = this.rows.get(`${userId}:${portal}`);
    return row ? PortalAccount.restore(row.account) : null;
  }

  async ofUser(userId: string) {
    return [...this.rows.values()]
      .filter(({ account }) => account.userId === userId)
      .map(({ account }) => PortalAccount.restore(account));
  }

  async linkedOf(portal: PortalId, now: Date) {
    return [...this.rows.values()]
      .map(({ account }) => PortalAccount.restore(account))
      .filter((a) => a.portal === portal && a.statusAt(now) === 'linked');
  }

  async withCredential(id: string) {
    const row = [...this.rows.values()].find((r) => r.account.id === id);
    return row
      ? { account: PortalAccount.restore(row.account), sealed: row.sealed }
      : null;
  }

  async saveStatus(account: PortalAccount, sealed: string) {
    const { userId, portal, status } = account.snapshot;
    const row = this.rows.get(`${userId}:${portal}`);
    if (row?.account.id === account.id && row.sealed === sealed)
      row.account = { ...row.account, status };
  }

  async save(account: PortalAccount, sealed: string) {
    const state = account.snapshot;
    this.rows.set(`${state.userId}:${state.portal}`, {
      account: state,
      sealed,
    });
  }

  async lock() {}

  async saveRequester(account: PortalAccount) {
    const state = account.snapshot;
    this.rows.set(`${state.userId}:${state.portal}`, {
      account: state,
      sealed: null,
    });
  }

  async remove(userId: string, portal: PortalId) {
    const key = `${userId}:${portal}`;
    const id = this.rows.get(key)?.account.id ?? null;
    this.rows.delete(key);
    return id;
  }

  async removeAllOf(userId: string) {
    const removed: { id: string; portal: PortalId }[] = [];
    for (const [key, { account }] of this.rows)
      if (account.userId === userId) {
        removed.push({ id: account.id, portal: account.portal });
        this.rows.delete(key);
      }
    return removed;
  }

  async adopt(portal: PortalId, instance: Instance) {
    let count = 0;
    for (const row of this.rows.values())
      if (
        row.account.portal === portal &&
        row.account.instance === NO_INSTANCE
      ) {
        row.account = { ...row.account, instance };
        count++;
      }
    return count;
  }
}

// what a sealed credential is bound to, as one key
const key = ({ id, userId, portal }: SealedFor) => `${id}:${userId}:${portal}`;

// seals as "sealed-<n>", keeping what each was, for its account only
export class FakeVault extends CredentialVault {
  private readonly kept: { credential: SealedCredential; boundTo: string }[] =
    [];

  seal(credential: SealedCredential, account: SealedFor) {
    this.kept.push({ credential, boundTo: key(account) });
    return `sealed-${this.kept.length - 1}`;
  }

  open(sealed: string, account: SealedFor) {
    const kept = this.kept[Number(sealed.slice('sealed-'.length))];
    if (kept?.boundTo !== key(account)) throw new UnreadableCredentialError();
    return kept.credential;
  }
}

// each user's picks, in the order made, and the portal course of their own
// each shows with, if any
export class InMemoryPicks extends PickRepository {
  readonly rows: { userId: string; portalCourseId: string; into?: string }[] =
    [];

  async ofUser(userId: string) {
    return this.rows
      .filter((row) => row.userId === userId)
      .map(({ portalCourseId }) => portalCourseId)
      .sort();
  }

  async ofUserWithInto(userId: string) {
    return {
      courses: await this.ofUser(userId),
      into: new Map(
        this.rows.flatMap(({ userId: theirs, portalCourseId, into }) =>
          theirs === userId && into ? [[portalCourseId, into] as const] : [],
        ),
      ),
    };
  }

  async add(userId: string, portalCourseId: string) {
    if (!(await this.ofUser(userId)).includes(portalCourseId))
      this.rows.push({ userId, portalCourseId });
  }

  async showWith(userId: string, portalCourseId: string, into: string | null) {
    const row = this.rows.find(
      (row) => row.userId === userId && row.portalCourseId === portalCourseId,
    );
    if (!row) throw new Error('no such pick');
    if (into) row.into = into;
    else delete row.into;
  }

  async remove(userId: string, portalCourseId: string) {
    this.keep(
      (row) => row.userId !== userId || row.portalCourseId !== portalCourseId,
    );
  }

  async removeAllOf(userId: string) {
    this.keep((row) => row.userId !== userId);
  }

  private keep(kept: (row: InMemoryPicks['rows'][number]) => boolean) {
    this.rows.splice(0, this.rows.length, ...this.rows.filter(kept));
  }
}

// each user's hidden courses, as "user:portal course"
export class InMemoryHidden extends HiddenCourseRepository {
  readonly rows = new Set<string>();

  async ofUser(userId: string) {
    return [...this.rows]
      .filter((key) => key.startsWith(`${userId}:`))
      .map((key) => key.slice(userId.length + 1))
      .sort();
  }

  async hide(userId: string, portalCourseIds: readonly string[]) {
    for (const id of portalCourseIds) this.rows.add(`${userId}:${id}`);
  }

  async show(userId: string, portalCourseIds: readonly string[]) {
    for (const id of portalCourseIds) this.rows.delete(`${userId}:${id}`);
  }

  async removeAllOf(userId: string) {
    for (const key of this.rows)
      if (key.startsWith(`${userId}:`)) this.rows.delete(key);
  }
}

// catalog, with these courses of each portal, and what else is asked
export const catalogBus = (
  catalogs: Record<string, CatalogCourseDto[]>,
  more: NonNullable<ConstructorParameters<typeof FakeBus>[0]> = [],
) =>
  new FakeBus([
    [
      ListPortalCatalogQuery,
      ({ portal, externalId }: ListPortalCatalogQuery) =>
        (catalogs[portal] ?? []).filter(
          (course) =>
            externalId === undefined || course.externalId === externalId,
        ),
    ],
    ...more,
  ]);

// what @Transactional() runs on without a database, from when a module
// that imports it is compiled
export const noTransactions = () =>
  ClsModule.forRoot({
    plugins: [
      new ClsPluginTransactional({
        adapter: new NoOpTransactionalAdapter({ tx: {}, disableWarning: true }),
      }),
    ],
  });

// PortalPicks and HiddenCourses on these fakes; @Transactional() runs,
// without a database
export async function picksOnFakes(links: PortalLinks, queries: FakeBus) {
  const fakes = { picks: new InMemoryPicks(), hidden: new InMemoryHidden() };
  const module = await Test.createTestingModule({
    imports: [noTransactions()],
    providers: [
      PortalPicks,
      HiddenCourses,
      { provide: PortalLinks, useValue: links },
      { provide: PickRepository, useValue: fakes.picks },
      { provide: HiddenCourseRepository, useValue: fakes.hidden },
      { provide: QueryBus, useValue: queries.queries },
    ],
  }).compile();
  await module.init();
  return {
    service: module.get(PortalPicks),
    hiddenCourses: module.get(HiddenCourses),
    ...fakes,
  };
}

// each account's requests, in the order asked; `accounts` drops an
// account's with it, as the foreign key's cascade does
export class InMemoryRequests extends RequestRepository {
  readonly byAccount = new Map<string, Request[]>();

  constructor(private readonly accounts?: InMemoryAccounts) {
    super();
  }

  async of(accountId: string) {
    if (
      this.accounts &&
      ![...this.accounts.rows.values()].some((r) => r.account.id === accountId)
    )
      return [];
    return [...(this.byAccount.get(accountId) ?? [])];
  }

  async add(accountId: string, request: Omit<Request, 'createdAt'>) {
    const had = this.byAccount.get(accountId) ?? [];
    if (had.some((r) => r.externalId === request.externalId)) return;
    this.byAccount.set(accountId, [
      ...had,
      { ...request, createdAt: new Date(had.length) },
    ]);
  }

  async remove(accountId: string, externalId: string) {
    const had = this.byAccount.get(accountId) ?? [];
    const left = had.filter((r) => r.externalId !== externalId);
    this.byAccount.set(accountId, left);
    return left.length < had.length;
  }
}
