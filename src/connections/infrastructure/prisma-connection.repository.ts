import { Injectable } from '@nestjs/common';
import {
  InjectTransactionHost,
  Transactional,
} from '@nestjs-cls/transactional';
import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { Prisma } from '../../generated/prisma/client.js';
import type { Connection as Row } from '../../generated/prisma/client.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { Connection, ConnectionRepository } from '../domain/connection.js';
import { ConnectionExistsError } from '../domain/errors.js';
import type { Owner } from '../domain/owner.js';

// the columns are the state's; their values were the domain's when written
const toConnection = (row: Row) =>
  Connection.restore({
    id: row.id,
    connectorId: row.connectorId,
    kind: row.kind,
    owner: { type: row.ownerType, id: row.ownerId },
    label: row.label,
    settings: row.settings as JsonObject,
    status: row.status,
    expiresAt: row.expiresAt,
    identity: row.identity,
    space: row.space,
    epoch: row.epoch,
    createdAt: row.createdAt,
  });

const ownerIs = ({ type, id }: Owner) => ({ ownerType: type, ownerId: id });

// Secrets go with their connection by the foreign key's cascade, and so do
// its links, sets, subscriptions and runs.
@Injectable()
export class PrismaConnectionRepository extends ConnectionRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  async find(id: string) {
    const row = await this.txHost.tx.connection.findUnique({ where: { id } });
    return row && toConnection(row);
  }

  async ofOwner(owner: Owner) {
    const rows = await this.txHost.tx.connection.findMany({
      where: ownerIs(owner),
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toConnection);
  }

  async ofOwners(owners: readonly Owner[]) {
    if (!owners.length) return [];
    const rows = await this.txHost.tx.connection.findMany({
      where: { OR: owners.map(ownerIs) },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toConnection);
  }

  async ofGroups() {
    const rows = await this.txHost.tx.connection.findMany({
      where: { ownerType: 'group' },
      orderBy: [{ ownerId: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toConnection);
  }

  async ofKind(connectorId: string, kind: string, owner: Owner) {
    const rows = await this.txHost.tx.connection.findMany({
      where: { connectorId, kind, ...ownerIs(owner) },
    });
    return rows.map(toConnection);
  }

  async byIdentity(connectorId: string, owner: Owner, identity: string) {
    const row = await this.txHost.tx.connection.findFirst({
      where: { connectorId, identity, ...ownerIs(owner) },
    });
    return row && toConnection(row);
  }

  async sealedOf(id: string) {
    const row = await this.txHost.tx.connectionSecret.findUnique({
      where: { connectionId: id },
    });
    return row?.sealed ?? null;
  }

  async ofConnector(connectorId: string) {
    const rows = await this.txHost.tx.connection.findMany({
      where: { connectorId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toConnection);
  }

  async stateOf(id: string) {
    const row = await this.txHost.tx.connection.findUnique({
      where: { id },
      select: { state: true },
    });
    return (row?.state ?? null) as JsonValue | null;
  }

  @Transactional()
  async save(connection: Connection, sealed: string | null) {
    const s = connection.snapshot;
    const data = {
      label: s.label,
      settings: s.settings,
      status: s.status,
      expiresAt: s.expiresAt,
      identity: s.identity,
      epoch: s.epoch,
    };
    const tx = this.txHost.tx;
    try {
      await tx.connection.upsert({
        where: { id: s.id },
        create: {
          ...data,
          id: s.id,
          connectorId: s.connectorId,
          kind: s.kind,
          ...ownerIs(s.owner),
          space: s.space,
          createdAt: s.createdAt,
        },
        update: data,
      });
    } catch (error) {
      // the unique (connector, owner, identity): a call at the same time
      // connected the same account of the source for the owner
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConnectionExistsError(s.connectorId);
      throw error;
    }
    if (sealed === null)
      await tx.connectionSecret.deleteMany({ where: { connectionId: s.id } });
    else
      await tx.connectionSecret.upsert({
        where: { connectionId: s.id },
        create: { connectionId: s.id, sealed },
        update: { sealed },
      });
  }

  async saveStatus(connection: Connection) {
    const { id, status, epoch } = connection.snapshot;
    await this.txHost.tx.connection.update({
      where: { id },
      data: { status, epoch },
    });
  }

  async remove(id: string) {
    await this.txHost.tx.connection.deleteMany({ where: { id } });
  }
}
