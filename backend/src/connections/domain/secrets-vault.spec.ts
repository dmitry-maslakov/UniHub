import { UnreadableSecretsError } from './errors.js';
import { fromSealedText, sealedText, secretsFor } from './secrets-vault.js';

describe('sealed secrets', () => {
  const sealed = {
    secrets: { token: 't' },
    settings: { site: 'https://a.example', n: 1 },
  };

  it('open to the secrets while the settings are the ones sealed', () => {
    const opened = fromSealedText(sealedText(sealed));
    expect(secretsFor(opened, { n: 1, site: 'https://a.example' })).toEqual({
      token: 't',
    });
  });

  it('open to nothing once the settings changed without the keys', () => {
    const opened = fromSealedText(sealedText(sealed));
    expect(() =>
      secretsFor(opened, { site: 'https://evil.example', n: 1 }),
    ).toThrow(UnreadableSecretsError);
  });

  it('read nothing that is not of their shape', () => {
    for (const text of [
      'token',
      '[]',
      '{"secrets":{}}',
      '{"secrets":1,"settings":{}}',
    ])
      expect(() => fromSealedText(text), text).toThrow(UnreadableSecretsError);
  });
});
