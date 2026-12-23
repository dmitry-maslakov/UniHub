import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { ConnectorKeyRepository } from '../domain/keys.js';

const KEY = {
  id: true,
  connectorId: true,
  createdAt: true,
  revokedAt: true,
} as const;

@Injectable()
export class PrismaConnectorKeyRepository extends ConnectorKeyRepository {
  constructor(@InjectTransactionHost() private readonly txHost: PrismaTxHost) {
    super();
  }

  add(connectorId: string, hash: string) {
    return this.txHost.tx.connectorKey.create({
      data: { connectorId, hash },
      select: KEY,
    });
  }

  ofConnector(connectorId: string) {
    return this.txHost.tx.connectorKey.findMany({
      where: { connectorId },
      select: KEY,
      orderBy: { createdAt: 'asc' },
    });
  }

  async revoke(connectorId: string, keyId: string, at: Date) {
    const { count } = await this.txHost.tx.connectorKey.updateMany({
      where: { id: keyId, connectorId, revokedAt: null },
      data: { revokedAt: at },
    });
    return count > 0;
  }

  async connectorOf(hash: string) {
    const row = await this.txHost.tx.connectorKey.findFirst({
      where: { hash, revokedAt: null },
      select: { connectorId: true },
    });
    return row?.connectorId ?? null;
  }
}
