import { transportSettings } from './transport.config.js';

describe('transportSettings', () => {
  it('serves nothing on gRPC unless GRPC_URL names an address', () => {
    expect(transportSettings.parse({}).grpc).toBeNull();
    expect(transportSettings.parse({ GRPC_URL: '' }).grpc).toBeNull();
    expect(transportSettings.parse({ GRPC_URL: '0.0.0.0:50051' }).grpc).toEqual(
      { host: '0.0.0.0', port: 50051 },
    );
    expect(() => transportSettings.parse({ GRPC_URL: 'nowhere' })).toThrow();
  });

  it('has sizes and limits that hold a large run', () => {
    expect(transportSettings.parse({})).toMatchObject({
      maxMessageBytes: 16 * 1024 * 1024,
      callsPerMinute: 6000,
      callTimeoutMs: 30_000,
    });
    expect(
      transportSettings.parse({
        CONNECTOR_MAX_MESSAGE_MB: '1',
        CONNECTOR_CALLS_PER_MINUTE: '10',
        CONNECTOR_CALL_TIMEOUT_SECONDS: '2',
      }),
    ).toMatchObject({
      maxMessageBytes: 1024 * 1024,
      callsPerMinute: 10,
      callTimeoutMs: 2000,
    });
    expect(() =>
      transportSettings.parse({ CONNECTOR_CALLS_PER_MINUTE: '0' }),
    ).toThrow();
  });
});
