import { Injectable, Scope, type Provider } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  Aggregator,
  ContentProcessor,
  CONTENT_REFERENCED,
} from '@app/plugin-sdk';
import { NestPluginDiscovery } from './nest-plugin-discovery.js';

@ContentProcessor({ name: 'pdf', version: 2, accepts: ['.PDF'] })
@Injectable()
class Pdf {
  async process() {
    return { parts: [] };
  }
}

@Aggregator({ name: 'feed', topics: [CONTENT_REFERENCED] })
@Injectable({ scope: Scope.TRANSIENT })
class TransientFeed {
  async handle() {}
}

@Aggregator({ name: 'feed', topics: [CONTENT_REFERENCED] })
@Injectable({ scope: Scope.REQUEST })
class RequestFeed {
  async handle() {}
}

// Nest itself finds the providers, as it does in the app
async function discovery(...plugins: Provider[]) {
  const module = await Test.createTestingModule({
    imports: [DiscoveryModule],
    providers: [NestPluginDiscovery, ...plugins],
  }).compile();
  return module.get(NestPluginDiscovery);
}

describe('NestPluginDiscovery', () => {
  it('finds the plugins by their decorators, with their specs checked', async () => {
    const found = (await discovery(Pdf)).find();

    const [pdf] = found.processors;
    expect([pdf.spec.name, pdf.spec.version]).toEqual(['pdf', 2]);
    expect(pdf.spec.match({ name: 'a.pdf', mime: null })).toBe('.PDF');
    expect(found.aggregators).toEqual([]);
  });

  it('refuses a plugin that is not one instance', async () => {
    for (const plugin of [TransientFeed, RequestFeed]) {
      const found = discovery(plugin).then((d) => d.find());
      await expect(found).rejects.toThrow(
        `plugin ${plugin.name} must be a singleton`,
      );
    }
  });
});
