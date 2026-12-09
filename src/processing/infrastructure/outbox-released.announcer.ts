import { Injectable } from '@nestjs/common';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Outbox } from '@nestjs/outbox';
import type { ContentHash } from '@app/kernel';
import {
  CONTENT_UNREFERENCED,
  type RunEvent,
} from '../../catalog/contracts.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { ReleasedAnnouncer } from '../application/ports.js';

@Injectable()
export class OutboxReleasedAnnouncer extends ReleasedAnnouncer {
  constructor(
    @InjectTransactionHost() private readonly txHost: PrismaTxHost,
    private readonly outbox: Outbox,
  ) {
    super();
  }

  async unreferenced(hashes: readonly ContentHash[]) {
    await this.outbox.add<RunEvent['payload']>(
      this.txHost.tx,
      hashes.map((hash): RunEvent => ({
        topic: CONTENT_UNREFERENCED,
        payload: { hash },
      })),
    );
  }
}
