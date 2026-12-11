import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { text } from 'node:stream/consumers';
import type { INestApplicationContext } from '@nestjs/common';
import { parse } from 'yaml';
import { z } from 'zod';
import { Seed, seedDocument } from '../application/seed.js';

// how long the run requests' handlers get before the app closes
const SETTLE_MS = 1000;

// npm run connections:seed -- <file|->: the hub made to match a YAML
// document (a file, or stdin for -), idempotently: a second run changes
// nothing, an edited file changes what it names. Nothing it doesn't name
// is removed. With APP_ROLE=api, so nothing else runs meanwhile. Secrets
// are never in it. README, Seeding connections:
//
//   groups:                      # created, or their name and domains set
//     - id: ftn                  # the group's slug; `all` is there already
//       name: FTN
//       emailDomains: [uns.ac.rs, ftn.uns.ac.rs]   # matched exactly
//   connectors:                  # external ones, registered if not there
//     - id: acs                  #   (POST /api/admin/connectors)
//       transport: grpc          # grpc (default) or http
//       url: null                # none for one that only pulls
//   connections:                 # groups' connections
//     - connector: website
//       kind: section            # optional: the only kind a group may own
//       owner: { group: all }    # a group's slug, or all
//       name: FTN vesti          # optional: its label, which matches it to
//                                #   the one there is (the connector's own
//                                #   label otherwise)
//       settings: { ... }        # the answers to the kind's form
//       removed: true            # optional: take the connection away
//
// A connection is configured with its connector as an admin's would be
// (Configure), so the connector checks its settings; one that only pulls
// (no url) has them checked against its manifest's fields. It is the one
// there is for the same account of the source, or with the same label, and
// left alone when nothing of it changed. A connection of an external
// connector that hasn't announced its manifest yet is skipped, and made by
// the next run. Exit code 1 when anything failed.
export async function seedConnections(
  app: INestApplicationContext,
  source: string | undefined,
) {
  if (!source) {
    console.error('usage: npm run connections:seed -- <file.yaml|->');
    process.exitCode = 2;
    return;
  }
  const yaml =
    source === '-' ? await text(process.stdin) : await readFile(source, 'utf8');
  const parsed = seedDocument.safeParse(parse(yaml) ?? {});
  if (!parsed.success) {
    console.error(`not a seed document:\n${z.prettifyError(parsed.error)}`);
    process.exitCode = 2;
    return;
  }
  const lines = await app.get(Seed).apply(parsed.data);
  for (const { what, outcome, detail } of lines)
    console.log(`${outcome.padEnd(9)} ${what}${detail ? `: ${detail}` : ''}`);
  if (lines.some((l) => l.outcome === 'failed')) process.exitCode = 1;
  // A connection made or changed asks for a run (RunRequestedEvent), and a
  // removed one's schedule is dropped (ConnectionRemovedEvent), by handlers
  // the bus doesn't wait for: a moment for them before the app closes. One
  // cut short is set right by the worker, which reconciles every
  // connection's schedule as it starts.
  if (lines.some((l) => ['created', 'updated', 'removed'].includes(l.outcome)))
    await setTimeout(SETTLE_MS);
}
