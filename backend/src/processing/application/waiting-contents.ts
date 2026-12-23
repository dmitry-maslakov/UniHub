import { Injectable } from '@nestjs/common';
import type { ContentHash, MediaType } from '@app/kernel';
import { PluginCatalog } from '../../plugins/contracts.js';
import { keyId, RepresentationRepository } from '../domain/representation.js';
import type { WaitingContent } from './queries.js';

// What the processors on are yet to make: the same rule as the reconciler's
// (no representation of the processor's current version), asked for many
// contents with one read. The contents among these files that wait for a
// processor: it's on, it takes the file and has no representation of its
// current version yet. A content that nothing waits for is left out; one
// in several files waits if it does for any of them.
@Injectable()
export class WaitingContents {
  constructor(
    private readonly plugins: PluginCatalog,
    private readonly representations: RepresentationRepository,
  ) {}

  async of(
    files: readonly {
      hash: ContentHash;
      name: string;
      mime: MediaType | null;
    }[],
  ) {
    const made = new Set(
      (
        await this.representations.keysOf([
          ...new Set(files.map(({ hash }) => hash)),
        ])
      ).map(keyId),
    );
    const waiting = new Map<ContentHash, WaitingContent>();
    for (const { hash, ...file } of files)
      for (const { processor } of this.plugins.processorsFor(file)) {
        const { name, version, heavy } = processor.spec;
        if (made.has(keyId({ hash, processor: name, version }))) continue;
        const content = waiting.get(hash) ?? {
          hash,
          text: false,
          pictures: false,
        };
        if (heavy) content.pictures = true;
        else content.text = true;
        waiting.set(hash, content);
      }
    return [...waiting.values()];
  }
}
