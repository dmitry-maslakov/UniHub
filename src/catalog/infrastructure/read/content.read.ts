import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { ContentHash, MediaType } from '@app/kernel';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import type {
  ContentNameDto,
  LinkedContentDto,
  LinkedTextDto,
} from '../../application/content.queries.js';

// What processing and search read of links by sha256 (content.queries.ts).

@Injectable()
export class ContentReads {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  // the names and types the links holding these bytes give them, each
  // pair once, in their order, at most `limit`; none once no link holds them
  names(hash: ContentHash, limit: number) {
    return this.txHost.tx.$queryRaw<ContentNameDto[]>`
      SELECT DISTINCT l.title AS name, l.mime FROM "Link" l
      JOIN "ContentRef" cr ON cr.id = l."contentRefId"
      WHERE cr.hash = ${hash}
      ORDER BY l.title, l.mime
      LIMIT ${limit}`;
  }

  // those of these bytes that a ContentRef holds, linked or in its grace:
  // the hub still has a reason to keep them, and what was made of them
  async held(hashes: readonly ContentHash[]) {
    if (!hashes.length) return [];
    const rows = await this.txHost.tx.contentRef.findMany({
      where: { hash: { in: [...hashes] } },
      select: { hash: true },
      distinct: ['hash'],
    });
    return rows.flatMap(({ hash }) =>
      hash === null ? [] : [hash as ContentHash],
    );
  }

  // a page of the bytes links hold, by hash, after the given one, for
  // walking all of them, each with up to `names` of its names as names()
  // gives them, the first `names` in the same order, so a record made of
  // one and keyed by the other agree
  async linkedContents(
    after: ContentHash | null,
    limit: number,
    names: number,
  ) {
    const rows = await this.txHost.tx.$queryRaw<
      { hash: ContentHash; names: { name: string; mime: string | null }[] }[]
    >`
      SELECT h.hash, n.names FROM (
        SELECT DISTINCT cr.hash FROM "Link" l
        JOIN "ContentRef" cr ON cr.id = l."contentRefId"
        WHERE cr.hash IS NOT NULL
          AND (${after}::text IS NULL OR cr.hash > ${after}::text)
        ORDER BY cr.hash
        LIMIT ${limit}
      ) h
      CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('name', x.name, 'mime', x.mime)
            ORDER BY x.name, x.mime) AS names
        FROM (
          SELECT DISTINCT l.title AS name, l.mime FROM "Link" l
          JOIN "ContentRef" cr ON cr.id = l."contentRefId"
          WHERE cr.hash = h.hash
          ORDER BY 1, 2
          LIMIT ${names}
        ) x
      ) n
      ORDER BY h.hash`;
    return rows.map(({ hash, names }): LinkedContentDto => ({
      hash,
      names: names.map(({ name, mime }) => ({
        name,
        mime: mime as MediaType | null,
      })),
    }));
  }

  // an item's text by its sha256, while a link names it; null otherwise
  async linkedText(hash: ContentHash) {
    const [row] = await this.txHost.tx.$queryRaw<{ body: string }[]>`
      SELECT t.body FROM "Text" t
      WHERE t.hash = ${hash}
        AND EXISTS (SELECT FROM "Link" l WHERE l."textHash" = t.hash)`;
    return row?.body ?? null;
  }

  // the titles the links naming this text give it (an announcement's, a
  // page's), each once, in their order, at most `limit`; none once no link
  // names it
  async textNames(hash: ContentHash, limit: number) {
    const rows = await this.txHost.tx.$queryRaw<{ name: string }[]>`
      SELECT DISTINCT l.title AS name FROM "Link" l
      WHERE l."textHash" = ${hash}
      ORDER BY 1
      LIMIT ${limit}`;
    return rows.map(({ name }) => name);
  }

  // a page of the texts links name, by hash, after the given one, each with
  // up to `names` of its titles
  linkedTexts(after: ContentHash | null, limit: number, names: number) {
    return this.txHost.tx.$queryRaw<LinkedTextDto[]>`
      SELECT h.hash, n.names FROM (
        SELECT DISTINCT l."textHash" AS hash FROM "Link" l
        WHERE l."textHash" IS NOT NULL
          AND (${after}::text IS NULL OR l."textHash" > ${after}::text)
        ORDER BY 1
        LIMIT ${limit}
      ) h
      CROSS JOIN LATERAL (
        SELECT array_agg(x.name ORDER BY x.name) AS names FROM (
          SELECT DISTINCT l.title AS name FROM "Link" l
          WHERE l."textHash" = h.hash
          ORDER BY 1
          LIMIT ${names}
        ) x
      ) n
      ORDER BY h.hash`;
  }
}
