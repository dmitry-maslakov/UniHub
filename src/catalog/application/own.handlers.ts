import { Inject } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { catalogConfig } from '../catalog.config.js';
import { RunStore } from '../infrastructure/run.store.js';
import { OwnUsageQuery, type OwnUsageDto } from './own.queries.js';

// what the run writer holds a personal connection to, counted as it counts
@QueryHandler(OwnUsageQuery)
export class OwnUsageHandler implements IQueryHandler<OwnUsageQuery> {
  constructor(
    private readonly store: RunStore,
    @Inject(catalogConfig.KEY)
    private readonly config: ConfigType<typeof catalogConfig>,
  ) {}

  async execute({ connectionId, space }: OwnUsageQuery): Promise<OwnUsageDto> {
    const [bytes, items] = await Promise.all([
      this.store.bytesOf(space),
      this.store.countLinks(connectionId),
    ]);
    return {
      bytes,
      items,
      maxBytes: this.config.personalMaxBytes,
      maxItems: this.config.personalMaxItems,
    };
  }
}
