import { Injectable } from '@nestjs/common';
import { CONTENT_REFERENCED, type Message } from '@app/plugin-sdk';
import type { ContentHash } from '@app/kernel';
import { PluginCatalog } from '../../plugins/contracts.js';
import { LIMITS } from '../domain/tree-budget.js';
import type {
  HandleJob,
  PluginJob,
  ProcessJob,
  UnpackJob,
} from './plugin-job.js';
import { ContentFacts, type FileFact } from './ports.js';

// some content, and the names its holders give it
export interface NamedContent {
  hash: ContentHash;
  names: readonly FileFact[];
}

// Which plugins get what: a message goes to the aggregators of its topic,
// bytes referenced to each processor that takes one of their names and to
// the unpacker that does. The reconciler and the unpacking queue through
// here too, so none of them can disagree.
@Injectable()
export class Dispatch {
  constructor(
    private readonly plugins: PluginCatalog,
    private readonly contents: ContentFacts,
  ) {}

  async jobsFor(messageId: string, message: Message): Promise<PluginJob[]> {
    const handle = this.plugins
      .aggregatorsFor(message.topic)
      .map(({ spec }): HandleJob => ({
        kind: 'handle',
        messageId,
        aggregator: spec.name,
        message,
      }));
    if (message.topic !== CONTENT_REFERENCED) return handle;
    const { hash } = message.payload;
    // no link holds it any longer: processing queued for content nobody
    // holds would keep its job id for a day, and the same content named
    // again meanwhile wouldn't be queued
    const names = await this.contents.holding(hash);
    if (!names.length) return handle;
    return [
      ...this.processing({ hash, names }),
      ...this.unpacking({ hash, names }),
      ...handle,
    ];
  }

  // a job per processor that takes any of its names
  processing({ hash, names }: NamedContent): ProcessJob[] {
    const jobs = new Map<string, ProcessJob>();
    for (const name of names)
      for (const {
        processor: { spec },
      } of this.plugins.processorsFor(name))
        jobs.set(spec.name, {
          kind: 'process',
          key: { hash, processor: spec.name, version: spec.version },
        });
    return [...jobs.values()];
  }

  // under the hub's limits now, by the first name an unpacker takes; a
  // member that's a container is opened in its root's walk, not by a job
  // of its own
  unpacking({ hash, names }: NamedContent): UnpackJob[] {
    for (const name of names) {
      const found = this.plugins.unpackerFor(name);
      if (!found) continue;
      const { spec } = found.unpacker;
      return [
        {
          kind: 'unpack',
          key: { hash, unpacker: spec.name, version: spec.version },
          policy: LIMITS.policy,
        },
      ];
    }
    return [];
  }
}
