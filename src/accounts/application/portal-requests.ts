import { Injectable } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Transactional } from '@nestjs-cls/transactional';
import { z } from 'zod';
import { InvalidAddressError } from '@app/plugin-sdk';
import { StoredText, type PortalId } from '@app/kernel';
import { IsAdminQuery } from '../../identity/contracts.js';
import {
  AccountsChangedCommand,
  PluginCatalog,
} from '../../plugins/contracts.js';
import { NotLinkableError } from '../domain/errors.js';
import {
  PortalAccount,
  PortalAccountRepository,
} from '../domain/portal-account.js';
import { PortalLinks } from '../domain/portal-links.js';
import {
  RequestRepository,
  checkRoom,
  type Request,
} from '../domain/requests.js';
import { AddressRefusedError } from './errors.js';

// what a connector made of an address, checked before it's kept: text
// postgres can keep, of a length a page can show
const course = z.object({
  externalId: StoredText.min(1).max(2048),
  name: StoredText.min(1).max(512),
  url: StoredText.min(1).max(2048),
});

// Courses users ask for by an address, of a portal linked by requests
// (README, Requested courses): each user's are read by an account of their
// own (PortalAccount.requester), made at their first and unlinked with
// their last, so a user reads only what they asked for. The portal's
// connector says what course an address is (TakesRequests); its runs find
// out whether it's there.
@Injectable()
export class PortalRequests {
  constructor(
    private readonly links: PortalLinks,
    private readonly accounts: PortalAccountRepository,
    private readonly requests: RequestRepository,
    private readonly plugins: PluginCatalog,
    private readonly queries: QueryBus,
    private readonly commands: CommandBus,
  ) {}

  // the user's, the first asked first; none before their first
  async of(userId: string, portal: PortalId): Promise<Request[]> {
    await this.check(userId, portal);
    const account = await this.accounts.find(userId, portal);
    return account?.mode === 'requests' ? this.requests.of(account.id) : [];
  }

  // The course the address is, asked for by the user, as kept, and their
  // account's run started now. Asked for again, it's no new one, and no
  // more may be asked for than REQUESTS_PER_PORTAL.
  async ask(userId: string, portal: PortalId, address: string) {
    await this.check(userId, portal);
    const asked = this.courseOf(portal, address);
    const { account, replaced, request } = await this.add(
      userId,
      portal,
      asked,
    );
    await this.changed(portal, { linked: [account], gone: replaced });
    return request;
  }

  // The course no longer the user's, and their account's run started now,
  // so it goes from what they read; with their last, the account goes.
  // Not asked for, and nothing changes.
  async drop(userId: string, portal: PortalId, externalId: string) {
    await this.check(userId, portal);
    const gone = await this.remove(userId, portal, externalId);
    if (gone === null) return;
    await this.changed(
      portal,
      gone.last ? { gone: [gone.account] } : { linked: [gone.account] },
    );
  }

  @Transactional()
  private async add(
    userId: string,
    portal: PortalId,
    asked: Omit<Request, 'createdAt'>,
  ) {
    await this.accounts.lock(userId, portal);
    const had = await this.accounts.find(userId, portal);
    const account = PortalAccount.requester(had, { userId, portal });
    if (account !== had) await this.accounts.saveRequester(account);
    checkRoom(await this.requests.of(account.id), asked.externalId);
    await this.requests.add(account.id, asked);
    // as kept: one asked for again, as it was first
    const kept = await this.requests.of(account.id);
    return {
      account: account.id,
      replaced: had && had.id !== account.id ? [had.id] : [],
      request: kept.find((r) => r.externalId === asked.externalId)!,
    };
  }

  @Transactional()
  private async remove(userId: string, portal: PortalId, externalId: string) {
    await this.accounts.lock(userId, portal);
    const account = await this.accounts.find(userId, portal);
    if (account?.mode !== 'requests') return null;
    if (!(await this.requests.remove(account.id, externalId))) return null;
    const last = (await this.requests.of(account.id)).length === 0;
    if (last) await this.accounts.remove(userId, portal);
    return { account: account.id, last };
  }

  // the connector's course for the address, or AddressRefusedError with
  // why, in its words; checked, as a plugin's answer is
  private courseOf(portal: PortalId, address: string) {
    const requester = this.plugins.requester(portal);
    if (!requester) throw new NotLinkableError(portal, 'requests');
    let answer: unknown;
    try {
      answer = requester.address(address);
    } catch (error) {
      if (error instanceof InvalidAddressError)
        throw new AddressRefusedError(error.issue);
      throw error;
    }
    const parsed = course.safeParse(answer);
    if (!parsed.success) throw new AddressRefusedError('not one it can keep');
    return parsed.data;
  }

  // NotLinkableError unless the portal is linked by requests, and by this
  // user (one only admins may)
  private async check(userId: string, portal: PortalId) {
    const admin = await this.queries.execute(new IsAdminQuery(userId));
    this.links.check(portal, 'requests', admin);
  }

  private changed(
    portal: PortalId,
    change: { linked?: string[]; gone?: string[] },
  ) {
    return this.commands.execute(new AccountsChangedCommand(portal, change));
  }
}
