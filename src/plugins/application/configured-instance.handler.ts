import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { ConfiguredInstanceQuery } from '../../catalog/contracts.js';
import { PluginCatalog } from './plugin-catalog.js';

// The site an admin's link names a portal course of: the one its
// connector's settings name.
@QueryHandler(ConfiguredInstanceQuery)
export class ConfiguredInstanceHandler implements IQueryHandler<ConfiguredInstanceQuery> {
  constructor(private readonly plugins: PluginCatalog) {}

  async execute({ portal }: ConfiguredInstanceQuery) {
    return this.plugins.configuredInstance(portal);
  }
}
