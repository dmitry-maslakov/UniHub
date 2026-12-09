import { Injectable, Scope } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Connector, type ConnectsSource } from '@app/plugin-sdk';
import { SdkBuiltinRunners } from './sdk-builtin-runners.js';

const manifest = (connector: string) => ({
  connector,
  title: connector,
  kinds: [{ id: 'site', title: 'A site' }],
  initiator: 'RUN_INITIATOR_HUB' as const,
  delivery: 'DELIVERY_PULL' as const,
  topType: 'course',
});

@Connector({ manifest: manifest('wiki') })
@Injectable()
class Wiki implements ConnectsSource {
  async configure() {
    return { error: 'no' };
  }
  async sync() {}
}

@Connector({ manifest: manifest('wiki') })
@Injectable()
class OtherWiki extends Wiki {}

@Connector({ manifest: manifest('feed') })
@Injectable({ scope: Scope.TRANSIENT })
class Transient extends Wiki {}

async function runners(...providers: (typeof Wiki)[]) {
  const app = await Test.createTestingModule({
    imports: [DiscoveryModule],
    providers: [SdkBuiltinRunners, ...providers],
  }).compile();
  return app.get(SdkBuiltinRunners);
}

describe('SdkBuiltinRunners', () => {
  it("are the sdk's @Connector providers, by the names they describe themselves by", async () => {
    const found = await runners(Wiki);
    expect(found.names()).toEqual(['wiki']);
    expect(found.find('wiki')).toBeInstanceOf(Wiki);
    expect(found.find('feed')).toBeNull();
  });

  it('refuse two of one name, and one that is not one instance', async () => {
    await expect(
      runners(Wiki, OtherWiki).then((r) => r.names()),
    ).rejects.toThrow('two built-in connectors are named "wiki"');
    await expect(runners(Transient).then((r) => r.names())).rejects.toThrow(
      'must be a singleton',
    );
  });
});
