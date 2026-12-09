import { Injectable } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { create } from '@bufbuild/protobuf';
import {
  ConfigureRequestSchema,
  ConfigureResponseSchema,
  RunGrantSchema,
  type ConfigureRequest,
} from '@app/connector-kit';
import { builtin, manifest } from '../../application/connections.fakes.js';
import { ConnectorUnavailableError } from '../../domain/errors.js';
import {
  BuiltinConnector,
  type InProcessConnector,
} from './builtin-connector.js';
import { InProcessTransport } from './in-process.transport.js';
import { NestBuiltinConnectors } from './nest-builtin-connectors.js';

@BuiltinConnector()
@Injectable()
class Wiki implements InProcessConnector {
  describe() {
    return manifest('wiki');
  }

  async configure({ step }: ConfigureRequest) {
    return create(ConfigureResponseSchema, { userError: 'step ' + step });
  }
}

// not marked: no connector
@Injectable()
class Other {}

async function boot() {
  const app = await Test.createTestingModule({
    imports: [DiscoveryModule],
    providers: [Wiki, Other, NestBuiltinConnectors, InProcessTransport],
  }).compile();
  await app.init();
  return app;
}

describe('built-in connectors', () => {
  it('are the providers marked, by the names they describe themselves by', async () => {
    const app = await boot();
    const found = await app.get(NestBuiltinConnectors).manifests();
    expect(found.map((m) => m.connector)).toEqual(['wiki']);
  });

  it('are called in process, the others not at all yet', async () => {
    const transport = (await boot()).get(InProcessTransport);
    const request = create(ConfigureRequestSchema, { kind: 'wiki', step: 's' });
    expect(
      (await transport.configure(builtin('wiki'), request)).userError,
    ).toBe('step s');
    await expect(transport.configure(builtin('gone'), request)).rejects.toThrow(
      ConnectorUnavailableError,
    );
    await expect(
      transport.configure({ ...builtin('wiki'), transport: 'grpc' }, request),
    ).rejects.toThrow(ConnectorUnavailableError);
  });

  it('push no run: a built-in one runs in process, the others have no transport yet', async () => {
    const transport = (await boot()).get(InProcessTransport);
    const grant = create(RunGrantSchema, { runId: 'r' });
    await expect(transport.sync(builtin('wiki'), grant)).rejects.toThrow(
      ConnectorUnavailableError,
    );
    await expect(
      transport.sync({ ...builtin('wiki'), transport: 'http' }, grant),
    ).rejects.toThrow(ConnectorUnavailableError);
  });
});
