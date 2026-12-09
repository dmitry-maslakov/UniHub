import type { Credential } from '@app/plugin-sdk';
import { NO_INSTANCE } from '@app/kernel';
import { ViewsShownQuery } from '../src/catalog/contracts.js';
import type { IngestService } from '../src/ingest/contracts.js';
import {
  AccountRunQuery,
  PortalReadersQuery,
} from '../src/plugins/application/accounts.js';
import { ConnectionDirectory } from '../src/plugins/application/connection-directory.js';
import type { InstanceAdoption } from '../src/plugins/application/instance-adoption.js';
import { catalogOf, pluginSettings } from './discovered-plugins.js';
import { FakeBus } from './fake-bus.js';

// The v1 connection directory over discovered plugins, for the unit specs
// of the old connector runs (which go with the runs module, connectors-v3
// plan, step 6). Apart from discovered-plugins.ts, so processing's specs
// don't load the v1 ingest it reads.

// Who runs are for: the users' own accounts `accounts` names for a portal,
// linked by `credentials` (one with none no longer reads), each reading the
// site its credential names; the shared account of any other portal, at
// the site `catalog`'s connector's settings name. Rows from before sites
// are adopted already, unless `adoption` says otherwise; the accounts
// `shown` names have had a pass shown, the others' runs are their first.
export const directoryOf = (
  accounts: Record<string, string[]> = {},
  credentials: Record<string, Credential> = {},
  ingest = {} as IngestService,
  catalog = catalogOf({}),
  adoption = { done: async () => {} } as InstanceAdoption,
  shown: readonly string[] = [],
) =>
  new ConnectionDirectory(
    ingest,
    new FakeBus([
      [
        PortalReadersQuery,
        ({ portal }: PortalReadersQuery) =>
          accounts[portal]
            ? { shared: false, accounts: accounts[portal] }
            : { shared: true },
      ],
      [
        AccountRunQuery,
        ({ account }: AccountRunQuery) =>
          credentials[account]
            ? {
                kind: 'token',
                credential: credentials[account],
                seal: `seal-of-${account}`,
                instance: credentials[account].url ?? NO_INSTANCE,
              }
            : null,
      ],
      [
        ViewsShownQuery,
        ({ accounts: asked }: ViewsShownQuery) =>
          asked.filter((account) => shown.includes(account)),
      ],
    ]).queries,
    pluginSettings(),
    catalog,
    adoption,
  );
