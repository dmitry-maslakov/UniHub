import { createHash, randomBytes } from 'node:crypto';

// An operator's key for an external connector (connectors-v3.md, §8): what
// it calls the hub with. Shown once, as it's made; kept as its sha256
export const KEY_PREFIX = 'ck_';

export const newKey = () =>
  `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;

export const hashOfKey = (key: string) =>
  createHash('sha256').update(key).digest('hex');

export interface ConnectorKey {
  id: string;
  connectorId: string;
  createdAt: Date;
  revokedAt: Date | null;
}

export abstract class ConnectorKeyRepository {
  abstract add(connectorId: string, hash: string): Promise<ConnectorKey>;
  abstract ofConnector(connectorId: string): Promise<ConnectorKey[]>;
  // false when the connector has no such key not revoked yet
  abstract revoke(
    connectorId: string,
    keyId: string,
    at: Date,
  ): Promise<boolean>;
  // the connector a key not revoked is of
  abstract connectorOf(hash: string): Promise<string | null>;
}
