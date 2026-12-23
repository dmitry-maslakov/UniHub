import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { connectionsConfig, type VaultKey } from '../connections.config.js';
import { NoVaultKeyError, UnreadableSecretsError } from '../domain/errors.js';
import {
  fromSealedText,
  sealedText,
  SecretsVault,
  type Sealed,
  type SealedFor,
} from '../domain/secrets-vault.js';

const CIPHER = 'aes-256-gcm';
// GCM's own nonce size, new and random for every seal; its full tag
const IV_BYTES = 12;
const TAG_BYTES = 16;

const text = (bytes: Buffer) => bytes.toString('base64url');
const bytes = (text: string) => Buffer.from(text, 'base64url');

// the additional data: none of the parts holds a NUL (a uuid, an owner's
// type and id, a connector's name), so joined by one they're told apart
const boundTo = ({ connectionId, owner, connectorId }: SealedFor) =>
  Buffer.from(
    [connectionId, `${owner.type}:${owner.id}`, connectorId].join('\0'),
  );

// AES-256-GCM from node:crypto, under CONNECTION_SECRETS: sealed as
// "version.iv.ciphertext.tag" (base64url), by the newest key, bound to the
// connection's id, owner and connector as additional data. Opens any
// listed version.
@Injectable()
export class AesGcmVault extends SecretsVault {
  private readonly keys: readonly VaultKey[];

  constructor(
    @Inject(connectionsConfig.KEY)
    { keys }: ConfigType<typeof connectionsConfig>,
  ) {
    super();
    this.keys = keys;
  }

  seal(sealed: Sealed, sealedFor: SealedFor) {
    const [newest] = this.keys;
    if (!newest) throw new NoVaultKeyError();
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(CIPHER, newest.key, iv, {
      authTagLength: TAG_BYTES,
    });
    cipher.setAAD(boundTo(sealedFor));
    const data = Buffer.concat([
      cipher.update(sealedText(sealed), 'utf8'),
      cipher.final(),
    ]);
    return [
      String(newest.version),
      text(iv),
      text(data),
      text(cipher.getAuthTag()),
    ].join('.');
  }

  open(sealed: string, sealedFor: SealedFor) {
    const [version, iv, data, tag, ...more] = sealed.split('.');
    const key = this.keys.find((k) => String(k.version) === version)?.key;
    if (!key || tag === undefined || more.length)
      throw new UnreadableSecretsError();
    let opened: Buffer;
    try {
      const decipher = createDecipheriv(CIPHER, key, bytes(iv), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(boundTo(sealedFor));
      decipher.setAuthTag(bytes(tag));
      opened = Buffer.concat([decipher.update(bytes(data)), decipher.final()]);
    } catch {
      // a wrong key, connection, owner, connector or tag: GCM tells none
      // apart
      throw new UnreadableSecretsError();
    }
    return fromSealedText(opened.toString('utf8'));
  }
}
