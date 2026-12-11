import { Injectable } from '@nestjs/common';
import type { JsonObject } from '@bufbuild/protobuf';
import { z } from 'zod';
import { kindsFor } from '../domain/connector.js';
import { NoSuchConnectorError } from '../domain/errors.js';
import { Configure, type SeedOutcome } from './configure.js';
import { Connections } from './connections.js';
import { Connectors } from './connectors.js';
import { GroupDirectory } from './ports.js';

// the group everyone is in: there already, never declared
const ALL_GROUP = 'all';

const name = z.string().regex(/^[a-z][a-z0-9_-]*$/);

// What the seed takes (connections:seed, README's Seeding connections):
// the groups, the external connectors and the groups' connections the hub
// should have. Secrets are never in it.
export const seedDocument = z.strictObject({
  groups: z
    .array(
      z.strictObject({
        // the group's slug, what connections name as their owner
        id: name,
        name: z.string().trim().min(1).max(200),
        emailDomains: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  // external connectors, as POST /api/admin/connectors registers them
  connectors: z
    .array(
      z.strictObject({
        id: name,
        transport: z.enum(['grpc', 'http']).default('grpc'),
        // none for one that only pulls
        url: z
          .url({ protocol: /^https?$/ })
          .nullable()
          .default(null),
      }),
    )
    .default([]),
  connections: z
    .array(
      z.strictObject({
        connector: name,
        // the connector's only kind a group may own, when it has one
        kind: name.optional(),
        owner: z.strictObject({ group: name }),
        // its label, which matches it to the one there is (the connector's
        // label when none is given)
        name: z.string().trim().min(1).max(200).optional(),
        // the answers to the kind's form, as an admin would give them
        settings: z.record(z.string(), z.json()).default({}),
        // the connection taken away, with all read through it; an entry
        // kept so marked removes nothing more on later runs
        removed: z.boolean().default(false),
      }),
    )
    .default([]),
});
export type SeedDocument = z.output<typeof seedDocument>;

// what the seed did to one thing it declares: skipped is for what can't be
// done yet, and is done by a later run; failed is the operator's to fix
export interface SeedLine {
  what: string;
  outcome: SeedOutcome | 'removed' | 'skipped' | 'failed';
  detail?: string;
}

const domainsOf = (domains: readonly string[]) =>
  [...new Set(domains.map((d) => d.trim().replace(/^@/, '').toLowerCase()))]
    .sort()
    .join(',');

// The hub made to match a seed document, through the use cases an admin's
// routes use (connectors-v3-plan.md, step 19): groups created or changed,
// external connectors registered, groups' connections configured with the
// connector (Configure) and left alone when nothing of theirs changed. So
// a second run changes nothing. Nothing the document doesn't name is
// removed; a connection it marks `removed` is, as an admin removes one.
// Each line stands on its own: one that fails leaves the rest.
@Injectable()
export class Seed {
  constructor(
    private readonly groups: GroupDirectory,
    private readonly connectors: Connectors,
    private readonly configure: Configure,
    private readonly connections: Connections,
  ) {}

  async apply(document: SeedDocument): Promise<SeedLine[]> {
    const lines: SeedLine[] = [];
    const attempt = async (
      what: string,
      step: () => Promise<Omit<SeedLine, 'what'>>,
    ) => {
      try {
        lines.push({ what, ...(await step()) });
      } catch (error) {
        lines.push({
          what,
          outcome: 'failed',
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    };

    const bySlug = new Map((await this.groups.list()).map((g) => [g.slug, g]));
    for (const group of document.groups)
      await attempt(`group ${group.id}`, async () => {
        const kept = bySlug.get(group.id);
        const declared = { name: group.name, emailDomains: group.emailDomains };
        if (!kept) {
          const id = await this.groups.create({ slug: group.id, ...declared });
          bySlug.set(group.id, { id, slug: group.id, ...declared });
          return { outcome: 'created' };
        }
        if (
          kept.name === group.name &&
          domainsOf(kept.emailDomains) === domainsOf(group.emailDomains)
        )
          return { outcome: 'unchanged' };
        await this.groups.update(kept.id, declared);
        return { outcome: 'updated' };
      });

    for (const connector of document.connectors)
      await attempt(`connector ${connector.id}`, async () => {
        const kept = await this.connectors.get(connector.id).catch((e) => {
          if (e instanceof NoSuchConnectorError) return null;
          throw e;
        });
        if (!kept) {
          await this.connectors.register(
            connector.id,
            connector.transport,
            connector.url,
          );
          return { outcome: 'created' };
        }
        if (kept.transport === 'builtin')
          throw new Error('a built-in connector of that name is there');
        if (
          kept.transport !== connector.transport ||
          kept.url !== connector.url
        )
          return {
            outcome: 'unchanged',
            detail: `registered as ${kept.transport} ${kept.url ?? '(no address)'}; the seed changes no registered connector`,
          };
        return { outcome: 'unchanged' };
      });

    for (const [i, entry] of document.connections.entries()) {
      const label =
        entry.name ??
        [entry.settings.name, entry.settings.url].find(
          (v) => typeof v === 'string',
        ) ??
        `#${i + 1}`;
      const what = `connection ${entry.connector} "${label}" of ${entry.owner.group}`;
      await attempt(what, async () => {
        const connector = await this.connectors.get(entry.connector);
        if (!connector.manifest)
          return {
            outcome: 'skipped',
            detail: `connector "${connector.id}" hasn't described or announced itself yet: its fields aren't known; run the seed again once it has`,
          };
        let kind = entry.kind;
        if (!kind) {
          const kinds = kindsFor(connector, 'group');
          if (kinds.length !== 1)
            throw new Error(
              `name its kind: ${kinds.map((k) => k.id).join(', ') || 'none is for a group'}`,
            );
          kind = kinds[0].id;
        }
        const group =
          entry.owner.group === ALL_GROUP
            ? ALL_GROUP
            : bySlug.get(entry.owner.group)?.id;
        if (!group) throw new Error(`no group "${entry.owner.group}"`);
        if (entry.removed) {
          const there = await this.configure.seeded(
            group,
            connector.id,
            kind,
            entry.settings as JsonObject,
            entry.name,
            typeof entry.settings.name === 'string'
              ? entry.settings.name
              : undefined,
          );
          if (!there) return { outcome: 'unchanged', detail: 'none there' };
          await this.connections.removeConnection(there);
          return { outcome: 'removed', detail: there.id };
        }
        const { connection, outcome } = await this.configure.seed(
          group,
          connector.id,
          kind,
          entry.settings as JsonObject,
          entry.name,
        );
        return { outcome, detail: connection.id };
      });
    }
    return lines;
  }
}
