import { Injectable } from '@nestjs/common';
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

const toEntry = (row: Row): ConnectorEntry => ({
  id: row.id,
  transport: row.transport,
  trust: row.trust,
  url: row.url,
  ownerUserId: row.ownerUserId,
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
  // and the app says so
  @Transactional()
  async saveBuiltin(connectors: readonly ConnectorEntry[]) {
    const now = new Date();
    for (const { id, manifest } of connectors) {
      const kept = await this.txHost.tx.connector.findUnique({
        where: { id },
        select: { transport: true },
      });
      if (kept && kept.transport !== 'builtin')
        throw new ConnectorExistsError(id);
      const data = { manifest: manifestJson(manifest!), announcedAt: now };
      await this.txHost.tx.connector.upsert({
        where: { id },
        create: { id, transport: 'builtin', trust: 'trusted', ...data },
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
          url: connector.url,
          ownerUserId: connector.ownerUserId,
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
