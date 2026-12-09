import { create } from '@bufbuild/protobuf';
import { ConfigureRequestSchema, RunGrantSchema } from '@app/connector-kit';
import type { ConnectConnectorClient } from '../../runs/contracts.js';
import {
  builtin,
  FakeTransport,
  manifest,
} from '../application/connections.fakes.js';
import { InProcessTransport } from './in-process/in-process.transport.js';
import { TransportRouter } from './transport-router.js';

describe('TransportRouter', () => {
  const inProcess = new FakeTransport(() => ({ userError: 'built in' }));
  const remote = new FakeTransport(() => ({ userError: 'remote' }));
  const router = new TransportRouter(
    inProcess as unknown as InProcessTransport,
    remote as unknown as ConnectConnectorClient,
  );
  const request = create(ConfigureRequestSchema, { kind: 'token' });

  it('calls a built-in connector in process and any other by the client, Configure, Describe and Sync alike', async () => {
    const wiki = builtin('wiki');
    const external = { ...wiki, id: 'acs', transport: 'grpc' as const };
    expect((await router.configure(wiki, request)).userError).toBe('built in');
    expect((await router.configure(external, request)).userError).toBe(
      'remote',
    );
    expect((await router.describe(wiki)).connector).toBe('wiki');
    expect(await router.describe({ ...external, manifest: null })).toEqual(
      manifest('acs'),
    );
    const grant = create(RunGrantSchema, { runId: 'r1' });
    await router.sync(external, grant);
    expect(remote.synced).toEqual([{ connector: 'acs', grant }]);
    expect(inProcess.synced).toEqual([]);
  });
});
