import { basename } from 'node:path';
import { Injectable } from '@nestjs/common';
import type { ContentHash } from '@app/kernel';
import { UnpackingRepository } from '../domain/unpacking.js';
import { ContentFacts, type FileFact } from './ports.js';

// What processors take some content by: the names the links holding it give
// it, and the members that hold it in the trees of containers a link holds,
// each by its file name (the last step of its path). A container no link
// holds any longer is no holder: what it holds is worth nothing to read.
@Injectable()
export class Holders {
  constructor(
    private readonly contents: ContentFacts,
    private readonly unpackings: UnpackingRepository,
  ) {}

  async of(hash: ContentHash): Promise<FileFact[]> {
    const named = await this.contents.holding(hash);
    const members: FileFact[] = [];
    // a content common to many trees (an empty __init__.py) is often in
    // one container more than once
    const live = new Map<ContentHash, boolean>();
    for (const { container, path, mime } of await this.unpackings.holding(
      hash,
    )) {
      if (!live.has(container))
        live.set(
          container,
          (await this.contents.holding(container)).length > 0,
        );
      if (live.get(container)) members.push({ name: basename(path), mime });
    }
    return [...named, ...members];
  }
}
