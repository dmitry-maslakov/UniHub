import type { JsonObject } from '@bufbuild/protobuf';
import stringify from 'fast-json-stable-stringify';
import { z } from 'zod';
import { UnreadableSecretsError } from './errors.js';
import type { Owner } from './owner.js';

// what a seal is bound to: the connection, its owner and its connector, so
// sealed secrets can't be moved to another connection's row, nor that row
// to another owner or connector
export interface SealedFor {
  connectionId: string;
  owner: Owner;
  connectorId: string;
}

// What's sealed: the secrets, and the settings they go with (a site's
// address a token is for), so neither can be changed without the keys
export interface Sealed {
  secrets: JsonObject;
  settings: JsonObject;
}

const SealedShape = z.object({
  secrets: z.record(z.string(), z.unknown()),
  settings: z.record(z.string(), z.unknown()),
});

export const sealedText = (sealed: Sealed) => JSON.stringify(sealed);

// What opens is what was sealed (the vault authenticates it), so only its
// shape is read back
export function fromSealedText(text: string): Sealed {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new UnreadableSecretsError();
  }
  const sealed = SealedShape.safeParse(json);
  if (!sealed.success) throw new UnreadableSecretsError();
  return sealed.data as Sealed;
}

// The secrets of a connection as it stands: its settings must be the ones
// they were sealed with, else someone changed them without the keys
export function secretsFor(opened: Sealed, settings: JsonObject) {
  if (stringify(opened.settings) !== stringify(settings))
    throw new UnreadableSecretsError();
  return opened.secrets;
}

// Keeps connections' secrets sealed at rest. A sealed one is nothing
// without the vault's keys, and opens only for what it was sealed for.
export abstract class SecretsVault {
  // NoVaultKeyError with no key to seal under
  abstract seal(sealed: Sealed, sealedFor: SealedFor): string;
  // UnreadableSecretsError for one that doesn't open
  abstract open(sealed: string, sealedFor: SealedFor): Sealed;
}
