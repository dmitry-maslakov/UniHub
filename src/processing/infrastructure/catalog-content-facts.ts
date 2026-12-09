import { Injectable } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import type { ContentHash } from '@app/kernel';
import {
  ContentNamesQuery,
  LinkedTextQuery,
  ListLinkedContentsQuery,
  ListLinkedTextsQuery,
  type LinkedContentDto,
} from '../../catalog/contracts.js';
import { ContentFacts, TextFacts } from '../application/ports.js';

const PAGE = 500;
// names read per content: more than a title record holds (MAX_NAMES), so
// the ones it keeps are among them
const NAMES = 50;

@Injectable()
export class CatalogContentFacts extends ContentFacts {
  constructor(private readonly queries: QueryBus) {
    super();
  }

  holding(hash: ContentHash) {
    return this.queries.execute(new ContentNamesQuery(hash, NAMES));
  }

  async *withContent() {
    let after: ContentHash | null = null;
    for (;;) {
      const page: LinkedContentDto[] = await this.queries.execute(
        new ListLinkedContentsQuery(after, PAGE, NAMES),
      );
      yield* page;
      if (page.length < PAGE) return;
      after = page[page.length - 1].hash;
    }
  }
}

@Injectable()
export class CatalogTextFacts extends TextFacts {
  constructor(private readonly queries: QueryBus) {
    super();
  }

  text(hash: ContentHash) {
    return this.queries.execute(new LinkedTextQuery(hash));
  }

  async *texts() {
    let after: ContentHash | null = null;
    for (;;) {
      const page: ContentHash[] = await this.queries.execute(
        new ListLinkedTextsQuery(after, PAGE),
      );
      yield* page;
      if (page.length < PAGE) return;
      after = page[page.length - 1];
    }
  }
}
