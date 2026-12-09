import { createSecretKey, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import { list, settings } from '../platform/config/settings.js';

export interface VaultKey {
  version: number;
  // a KeyObject, which never shows its bytes when printed
  key: KeyObject;
}

// 32 random bytes in base64, as openssl rand -base64 32 makes them
const KEY = /^[A-Za-z0-9+/]{43}=$/;

// "2:<key>, 1:<key>": the keys connections' secrets are sealed under, by
// version, the newest first. Never the issue's input: these are keys.
const keys = list.transform((pairs, ctx) => {
  const found: VaultKey[] = [];
  for (const pair of pairs) {
    const at = pair.indexOf(':');
    const version = Number(pair.slice(0, at).trim());
    const key = pair.slice(at + 1).trim();
    if (
      !Number.isSafeInteger(version) ||
      version < 1 ||
      !KEY.test(key) ||
      found.some((k) => k.version === version)
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'version:key pairs, each version a whole number from 1, once, and each key 32 random bytes in base64 (openssl rand -base64 32)',
      });
      return z.NEVER;
    }
    found.push({ version, key: createSecretKey(Buffer.from(key, 'base64')) });
  }
  return found.sort((a, b) => b.version - a.version);
});

export const connectionsSettings = z
  .object({
    // Keys of their own, apart from BETTER_AUTH_SECRET: the newest seals,
    // any listed opens. A version taken off leaves what it sealed
    // unreadable, old backups' copies too. None: a connection with secrets
    // can't be made (SecretsVault)
    CONNECTION_SECRETS: keys,
  })
  .transform((env) => ({ keys: env.CONNECTION_SECRETS }));

export const connectionsConfig = settings('connections', connectionsSettings);
