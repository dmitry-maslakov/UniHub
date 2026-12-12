import { Injectable } from '@nestjs/common';
import type { ContentHash } from '@app/kernel';
import {
  ContentReads,
  type LinkedContentDto,
  type LinkedTextDto,
} from '../../catalog/contracts.js';
import { ContentFacts, TextFacts } from '../application/ports.js';

const PAGE = 500;
// names read per content or text: more than a title record holds
// (MAX_NAMES), so the ones it keeps are among them
const NAMES = 50;

@Injectable()
export class CatalogContentFacts extends ContentFacts {
  constructor(private readonly reads: ContentReads) {
    super();
  }

  holding(hash: ContentHash) {
    return this.reads.names(hash, NAMES);
  }

  async held(hashes: readonly ContentHash[]) {
    const found = new Set<ContentHash>();
    for (let i = 0; i < hashes.length; i += PAGE)
      for (const hash of await this.reads.held(hashes.slice(i, i + PAGE)))
        found.add(hash);
    return found;
  }

  async *withContent() {
    let after: ContentHash | null = null;
    for (;;) {
      const page: LinkedContentDto[] = await this.reads.linkedContents(
        after,
        PAGE,
        NAMES,
      );
      yield* page;
      if (page.length < PAGE) return;
      after = page[page.length - 1].hash;
    }
  }
}

@Injectable()
export class CatalogTextFacts extends TextFacts {
  constructor(private readonly reads: ContentReads) {
    super();
  }

  text(hash: ContentHash) {
    return this.reads.linkedText(hash);
  }

  titles(hash: ContentHash) {
    return this.reads.textNames(hash, NAMES);
  }

  async *texts() {
    let after: ContentHash | null = null;
    for (;;) {
      const page: LinkedTextDto[] = await this.reads.linkedTexts(
        after,
        PAGE,
        NAMES,
      );
      yield* page;
      if (page.length < PAGE) return;
      after = page[page.length - 1].hash;
    }
  }
}
