import { Injectable } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import type { ContentHash } from '@app/kernel';
import { BlobStore } from '../../storage/contracts.js';
import { RepresentationRepository } from '../domain/representation.js';
import { kept, UnpackingRepository } from '../domain/unpacking.js';
import { ContentFacts, ReleasedAnnouncer } from './ports.js';

// What catalog's `content-unreferenced` comes to (connectors-v3.md, §7): the
// last look, and then what was made of the bytes and the bytes. Catalog says
// nothing refers to them at its commit, which is a while ago by now, and it
// doesn't see archives' members, so this asks again, for a ContentRef that
// holds them or a member of a tree whose archive one does.
//
// In this order, so a failure leaves bytes and never a text or a tree with
// none:
// 1. in one transaction: the texts and the tree of the bytes go, and the
//    members of the tree are announced (the outbox keeps them for as long as
//    the transaction does)
// 2. after its commit, the bytes
// The message is published again after a failure in either, which finds
// nothing left to drop and deletes what is still there.
@Injectable()
export class ReleaseContent {
  constructor(
    private readonly contents: ContentFacts,
    private readonly representations: RepresentationRepository,
    private readonly unpackings: UnpackingRepository,
    private readonly announcer: ReleasedAnnouncer,
    private readonly blobs: BlobStore,
  ) {}

  // false: something refers to the bytes, nothing was let go
  async run(hash: ContentHash): Promise<boolean> {
    if (!(await this.dropDerived(hash))) return false;
    await this.blobs.delete(hash);
    return true;
  }

  @Transactional()
  private async dropDerived(hash: ContentHash) {
    if (await this.referred(hash)) return false;
    const tree = await this.unpackings.current(hash);
    await this.representations.removeOf([hash]);
    await this.unpackings.removeOf([hash]);
    const members = [
      ...new Set(kept(tree?.members ?? []).map((member) => member.hash)),
    ].filter((member) => member !== hash);
    if (members.length) await this.announcer.unreferenced(members);
    return true;
  }

  // a ContentRef holds it, or it's a member of a tree whose archive one holds
  private async referred(hash: ContentHash) {
    if ((await this.contents.held([hash])).size) return true;
    const archives = [
      ...new Set((await this.unpackings.holding(hash)).map((m) => m.container)),
    ];
    return archives.length > 0 && (await this.contents.held(archives)).size > 0;
  }
}
