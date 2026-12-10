import { randomBytes } from 'node:crypto';
import { connectionsSettings } from '../connections.config.js';
import { NoVaultKeyError, UnreadableSecretsError } from '../domain/errors.js';
import type { SealedFor } from '../domain/secrets-vault.js';
import { AesGcmVault } from './aes-gcm.vault.js';

const key = () => randomBytes(32).toString('base64');
const [ONE, TWO] = [key(), key()];
const vault = (CONNECTION_SECRETS: string) =>
  new AesGcmVault(connectionsSettings.parse({ CONNECTION_SECRETS }));

const TOKEN = '1~the-pasted-token';
const SEALED = {
  secrets: { token: TOKEN },
  settings: { site: 'https://canvas.example.edu' },
};
const FOR: SealedFor = {
  connectionId: '9b2f6a52-7d1c-4a51-9a51-6a1f2c3d4e5f',
  owner: { type: 'user', id: 'ana' },
  connectorId: 'canvas',
};

describe('AesGcmVault', () => {
  it('seals under the newest key, and opens it again, settings and all', () => {
    const v = vault(`1:${ONE}, 2:${TWO}`);
    const sealed = v.seal(SEALED, FOR);
    expect(sealed).toMatch(/^2\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(sealed).not.toContain(TOKEN);
    expect(sealed).not.toContain('example');
    expect(v.open(sealed, FOR)).toEqual(SEALED);
  });

  it('seals anew each time, the same secrets never twice alike', () => {
    const v = vault(`1:${ONE}`);
    expect(v.seal(SEALED, FOR)).not.toBe(v.seal(SEALED, FOR));
  });

  it('opens what an older key sealed while that key is listed: rotation', () => {
    const sealed = vault(`1:${ONE}`).seal(SEALED, FOR);
    expect(vault(`2:${TWO}, 1:${ONE}`).open(sealed, FOR)).toEqual(SEALED);
    expect(() => vault(`2:${TWO}`).open(sealed, FOR)).toThrow(
      UnreadableSecretsError,
    );
  });

  it('opens only for the connection, owner and connector it was sealed for', () => {
    const v = vault(`1:${ONE}`);
    const sealed = v.seal(SEALED, FOR);
    for (const other of [
      { ...FOR, connectionId: '0c0ffee0-7d1c-4a51-9a51-6a1f2c3d4e5f' },
      { ...FOR, owner: { type: 'user' as const, id: 'bob' } },
      { ...FOR, owner: { type: 'group' as const, id: 'ana' } },
      { ...FOR, connectorId: 'moodle' },
    ])
      expect(() => v.open(sealed, other), JSON.stringify(other)).toThrow(
        UnreadableSecretsError,
      );
  });

  it('opens nothing changed or malformed', () => {
    const v = vault(`1:${ONE}`);
    const [version, iv, data, tag] = v.seal(SEALED, FOR).split('.');
    const flipped =
      data.slice(0, -2) + (data.at(-2) === 'A' ? 'B' : 'A') + data.slice(-1);
    for (const bad of [
      [version, iv, flipped, tag].join('.'),
      [version, iv, data].join('.'),
      [version, iv, data, tag, 'x'].join('.'),
      ['9', iv, data, tag].join('.'),
      'not sealed',
    ])
      expect(() => v.open(bad, FOR)).toThrow(UnreadableSecretsError);
  });

  it('seals nothing with no key', () => {
    expect(() => vault('').seal(SEALED, FOR)).toThrow(NoVaultKeyError);
  });
});
