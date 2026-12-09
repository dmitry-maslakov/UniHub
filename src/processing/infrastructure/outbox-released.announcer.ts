import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectTransactionHost } from '@nestjs-cls/transactional';
import { Outbox } from '@nestjs/outbox';
import type { ContentHash } from '@app/kernel';
import {
  CONTENT_UNREFERENCED,
  type RunEvent,
} from '../../catalog/contracts.js';
import type { PrismaTxHost } from '../../platform/database/prisma.service.js';
import { ReleasedAnnouncer } from '../application/ports.js';

// The outbox is looked up on first use, not injected: the outbox's relay
// holds PluginsOutboxTransport, which holds ReleaseContent, which holds this,
// so injecting Outbox here would be a cycle the outbox's factories can't take.
@Injectable()
export class OutboxReleasedAnnouncer extends ReleasedAnnouncer {
  private outbox?: Outbox;

  constructor(
    @InjectTransactionHost() private readonly txHost: PrismaTxHost,
    private readonly modules: ModuleRef,
  ) {
    super();
  }

  async unreferenced(hashes: readonly ContentHash[]) {
    this.outbox ??= this.modules.get(Outbox, { strict: false });
    await this.outbox.add<RunEvent['payload']>(
      this.txHost.tx,
      hashes.map((hash): RunEvent => ({
        topic: CONTENT_UNREFERENCED,
        payload: { hash },
      })),
    );
  }
}
