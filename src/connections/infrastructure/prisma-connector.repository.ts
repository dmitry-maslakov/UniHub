import { Injectable, Logger } from '@nestjs/common';
import {
  InjectTransactionHost,
  Transactional,
} from '@nestjs-cls/transactional';
import { fromJson, toJson, type JsonValue } from '@bufbuild/protobuf';
import { ManifestSchema, type Manifest } from '@app/connector-kit';
import {
  Prisma,
  type Connector as Row,
} from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import {
  ConnectorRepository,
  type ConnectorEntry,
} from '../domain/connector.js';
import { ConnectorExistsError } from '../domain/errors.js';

// A manifest is kept in the proto's JSON form; {} is none yet. One that no
// longer reads (a field taken off the proto) is none either, till the
// connector says again what it is
function manifestOf(json: Prisma.JsonValue): Manifest | null {
  if (typeof json !== 'object' || !json || !Object.keys(json).length)
    return null;
  try {
    return fromJson(ManifestSchema, json as JsonValue);
  } catch {
    return null;
  }
}

const manifestJson = (manifest: Manifest) =>
  toJson(ManifestSchema, manifest) as Prisma.InputJsonValue;

const logger = new Logger('PrismaConnectorRepository');

// No app writes http any longer, and no row should have it: one that does
// is read as grpc (it calls the hub as acs does), its url unused, and said
const transportOf = (row: Row) => {
  if (row.transport === 'http')
    logger.warn(`connector ${row.id} is http, which the hub no longer calls`);
  return row.transport === 'builtin' ? 'builtin' : 'grpc';
};

const toEntry = (row: Row): ConnectorEntry => ({
  id: row.id,
  transport: transportOf(row),
  trust: row.trust,
  ownerUserId: row.ownerUserId,
  perUser: row.perUser,
  confirms: row.confirms,
  manifest: manifestOf(row.manifest),
});

@Injectable()
export class PrismaConnectorRepository extends ConnectorRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async all() {
    const rows = await this.txHost.tx.connector.findMany({
      orderBy: { id: 'asc' },
    });
    return rows.map(toEntry);
  }

  async find(id: string) {
    const row = await this.txHost.tx.connector.findUnique({ where: { id } });
    return row && toEntry(row);
  }

  // A name an external connector has already is the operator's mistake,
  // and the app says so. What a built-in one declares (its trust, perUser,
  // confirms) is its code's, kept as found each time; its connections keep
  // the spaces they were made with
  @Transactional()
  async saveBuiltin(connectors: readonly ConnectorEntry[]) {
    const now = new Date();
    for (const { id, manifest, trust, perUser, confirms } of connectors) {
      const kept = await this.txHost.tx.connector.findUnique({
        where: { id },
        select: { transport: true },
      });
      if (kept && kept.transport !== 'builtin')
        throw new ConnectorExistsError(id);
      const data = {
        trust,
        perUser,
        confirms,
        manifest: manifestJson(manifest!),
        announcedAt: now,
      };
      await this.txHost.tx.connector.upsert({
        where: { id },
        create: { id, transport: 'builtin', ...data },
        update: data,
      });
    }
  }

  async add(connector: ConnectorEntry) {
    try {
      await this.txHost.tx.connector.create({
        data: {
          id: connector.id,
          transport: connector.transport,
          trust: connector.trust,
          ownerUserId: connector.ownerUserId,
          perUser: connector.perUser,
          confirms: connector.confirms,
          ...(connector.manifest && {
            manifest: manifestJson(connector.manifest),
          }),
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConnectorExistsError(connector.id);
      throw error;
    }
  }

  async saveManifest(id: string, manifest: Manifest, at: Date) {
    await this.txHost.tx.connector.update({
      where: { id },
      data: { manifest: manifestJson(manifest), announcedAt: at },
    });
  }

  async removeOwnedBy(userId: string) {
    await this.txHost.tx.connector.deleteMany({
      where: { ownerUserId: userId, trust: 'personal' },
    });
  }
}
