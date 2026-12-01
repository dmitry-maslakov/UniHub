import { Command, Query } from '@nestjs/cqrs';
import type { Credential } from '@app/plugin-sdk';
import type { Instance, PortalId } from '@app/kernel';

// What plugins ask of users' own accounts, which the accounts module keeps
// and answers (it depends on plugins, not the other way round), and what
// it tells plugins of them.

// whose views a portal's runs are: the shared account's, or the users' own
// accounts' that read now (linked, not expired nor revoked)
export type PortalReaders =
  { shared: true } | { shared: false; accounts: string[] };

export class PortalReadersQuery extends Query<PortalReaders> {
  constructor(readonly portal: PortalId) {
    super();
  }
}

// What a run of a user's account gets, and the portal's site it reads,
// which its records are stamped with. A token's account: the credential it
// was linked by, and which seal of it that is (nothing of the credential),
// to say which one the portal refused. A requester's: the courses its user
// asked for, by the portal's ids.
export type AccountRun = { instance: Instance } & (
  | { kind: 'token'; credential: Credential; seal: string }
  | { kind: 'requests'; requested: string[] }
);

// null once the account no longer reads
export class AccountRunQuery extends Query<AccountRun | null> {
  constructor(readonly account: string) {
    super();
  }
}

// The portal no longer takes the account's credential of `seal`: it reads
// nothing till it's linked again. One linked again since, by another
// credential, stays as it is.
export class AccountRejectedCommand extends Command<void> {
  constructor(
    readonly account: string,
    readonly seal: string,
  ) {
    super();
  }
}

// Users' accounts of the portal linked, or gone (unlinked, replaced by
// another portal user's, their user deleted): the portal's runs follow,
// and a gone account's connection is forgotten, what it saved and saw.
export class AccountsChangedCommand extends Command<void> {
  constructor(
    readonly portal: PortalId,
    readonly change: { linked?: string[]; gone?: string[] },
  ) {
    super();
  }
}

// The portal's accounts kept with no site, from before its connector told
// its sites apart, are the site's (README, Canvas): how many were, in the
// transaction of whoever asks, beside the records' own
export class AdoptAccountsCommand extends Command<number> {
  constructor(
    readonly portal: PortalId,
    readonly instance: Instance,
  ) {
    super();
  }
}
