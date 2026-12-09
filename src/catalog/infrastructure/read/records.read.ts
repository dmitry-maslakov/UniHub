import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { ContentHash, Json, MediaType, PortalId } from '@app/kernel';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../../platform/database/prisma.service.js';
import {
  GetFileQuery,
  GetItemQuery,
  GetPortalCourseQuery,
  ListFilesOfContentQuery,
  ListFilesWithContentQuery,
  ListItemsQuery,
  type FileDto,
  type ItemDto,
} from '../../application/records.queries.js';

// What processing and plugins read of items, whoever reads them
// (records.queries.ts): an item by the first of its links, by id

const link = {
  id: true,
  rootId: true,
  parentId: true,
  type: true,
  title: true,
  url: true,
  mime: true,
  size: true,
  publishedAt: true,
  sourceUpdatedAt: true,
  meta: true,
  textHash: true,
  updatedAt: true,
  contentRef: { select: { hash: true } },
} satisfies Prisma.LinkSelect;

type Row = { id: string; space: string; key: string } & {
  links: Prisma.LinkGetPayload<{ select: typeof link }>[];
};

const withContent = { contentRefId: { not: null } } as const;
const withoutContent = { contentRefId: null } as const;

const select = (where: Prisma.LinkWhereInput) =>
  ({
    id: true,
    space: true,
    key: true,
    links: { where, select: link, orderBy: { id: 'asc' }, take: 1 },
  }) as const;

const fileOf = ({ id, space, key, links: [l] }: Row): FileDto | null =>
  l
    ? {
        id,
        portal: space as PortalId,
        externalId: key,
        portalCourseId: l.rootId,
        itemId: l.parentId === l.rootId ? null : l.parentId,
        name: l.title,
        path: '',
        url: l.url,
        size: l.size === null ? null : Number(l.size),
        mime: l.mime as MediaType | null,
        sourceUpdatedAt: l.sourceUpdatedAt,
        contentHash: (l.contentRef?.hash ?? null) as ContentHash | null,
        removed: false,
      }
    : null;

@QueryHandler(GetPortalCourseQuery)
export class GetPortalCourseHandler implements IQueryHandler<GetPortalCourseQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ id }: GetPortalCourseQuery) {
    const row = await this.txHost.tx.item.findUnique({
      where: { id },
      select: select({ rootId: id }),
    });
    const l = row?.links[0];
    if (!row || !l) return null;
    return {
      id,
      portal: row.space as PortalId,
      externalId: row.key,
      name: l.title,
      url: l.url,
      meta: l.meta as Json | null,
    };
  }
}

@QueryHandler(GetItemQuery)
export class GetItemHandler implements IQueryHandler<GetItemQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ id }: GetItemQuery): Promise<ItemDto | null> {
    const row = await this.txHost.tx.item.findUnique({
      where: { id },
      select: select(withoutContent),
    });
    if (!row) return null;
    const l = row.links[0];
    const text = l?.textHash
      ? await this.txHost.tx.text.findUnique({
          where: { hash: l.textHash },
          select: { body: true },
        })
      : null;
    return {
      id,
      portal: row.space as PortalId,
      externalId: row.key,
      portalCourseId: l?.rootId ?? null,
      kind: l?.type ?? '',
      title: l?.title ?? null,
      url: l?.url ?? null,
      publishedAt: l?.publishedAt ?? null,
      raw: {
        ...(l?.meta && typeof l.meta === 'object' && !Array.isArray(l.meta)
          ? (l.meta as Record<string, Json>)
          : {}),
        ...(text && { text: text.body }),
      },
      removed: !l,
      updatedAt: l?.updatedAt ?? new Date(0),
    };
  }
}

@QueryHandler(GetFileQuery)
export class GetFileHandler implements IQueryHandler<GetFileQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ id }: GetFileQuery) {
    const row = await this.txHost.tx.item.findUnique({
      where: { id },
      select: select(withContent),
    });
    return row && fileOf(row);
  }
}

@QueryHandler(ListFilesOfContentQuery)
export class ListFilesOfContentHandler implements IQueryHandler<ListFilesOfContentQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ hash }: ListFilesOfContentQuery) {
    const where = { contentRef: { hash } } satisfies Prisma.LinkWhereInput;
    const rows = await this.txHost.tx.item.findMany({
      where: { links: { some: where } },
      select: select(where),
      orderBy: { id: 'asc' },
    });
    return rows.flatMap((row) => fileOf(row) ?? []);
  }
}

@QueryHandler(ListItemsQuery)
export class ListItemsHandler implements IQueryHandler<ListItemsQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ after, limit }: ListItemsQuery) {
    const where = {
      ...withoutContent,
      rootId: { not: null },
    } satisfies Prisma.LinkWhereInput;
    const rows = await this.txHost.tx.item.findMany({
      where: {
        links: { some: where },
        ...(after !== null && { id: { gt: after } }),
      },
      select: { id: true, links: { where, select: { updatedAt: true } } },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map(({ id, links }) => ({
      id,
      updatedAt: new Date(
        Math.max(...links.map(({ updatedAt }) => updatedAt.getTime())),
      ),
    }));
  }
}

@QueryHandler(ListFilesWithContentQuery)
export class ListFilesWithContentHandler implements IQueryHandler<ListFilesWithContentQuery> {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {}

  async execute({ after, limit }: ListFilesWithContentQuery) {
    const where = {
      contentRef: { hash: { not: null } },
    } satisfies Prisma.LinkWhereInput;
    const rows = await this.txHost.tx.item.findMany({
      where: {
        links: { some: where },
        ...(after !== null && { id: { gt: after } }),
      },
      select: select(where),
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.flatMap((row) => fileOf(row) ?? []);
  }
}
