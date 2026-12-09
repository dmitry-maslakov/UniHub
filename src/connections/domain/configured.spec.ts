import { create, type MessageInitShape } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { ConfigureDoneSchema } from '@app/connector-kit';
import { configuredOf } from './configured.js';
import { InvalidConfigurationError } from './errors.js';

const done = (init: MessageInitShape<typeof ConfigureDoneSchema>) =>
  configuredOf('canvas', create(ConfigureDoneSchema, init));

describe('configuredOf', () => {
  it('reads settings, secrets, a label and the account', () => {
    const at = new Date('2027-01-01T00:00:00Z');
    expect(
      done({
        settingsJson: '{"site":"https://canvas.example.edu"}',
        secretsJson: '{"token":"t"}',
        label: '  Canvas  ',
        identity: '4242',
        expiresAt: timestampFromDate(at),
      }),
    ).toEqual({
      settings: { site: 'https://canvas.example.edu' },
      secrets: { token: 't' },
      label: 'Canvas',
      identity: '4242',
      expiresAt: at,
    });
  });

  it('takes none for empty settings, secrets or account', () => {
    expect(done({ label: 'x', identity: ' ' })).toMatchObject({
      settings: {},
      secrets: {},
      identity: null,
      expiresAt: null,
    });
  });

  it('refuses what the hub cannot keep', () => {
    for (const bad of [
      { label: 'x', settingsJson: '[1]' },
      { label: 'x', settingsJson: '{' },
      { label: 'x', secretsJson: '"t"' },
      { label: ' ' },
      { label: 'x'.repeat(201) },
      { label: 'x', identity: 'i'.repeat(513) },
      { label: 'x', settingsJson: JSON.stringify({ a: 'b'.repeat(70_000) }) },
    ])
      expect(() => done(bad), JSON.stringify(bad).slice(0, 60)).toThrow(
        InvalidConfigurationError,
      );
  });
});
