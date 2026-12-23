import { Injectable } from '@nestjs/common';
import { NoSuchConnectorError, NoSuchKeyError } from '../domain/errors.js';
import {
  ConnectorKeyRepository,
  hashOfKey,
  KEY_PREFIX,
  newKey,
} from '../domain/keys.js';
import { Connectors } from './connectors.js';

// Operators' keys for external connectors (connectors-v3.md, §8): a key is
// shown once, as it's made, and kept as its sha256. A built-in connector
// calls nothing and has none.
@Injectable()
export class ConnectorKeys {
  constructor(
    private readonly connectors: Connectors,
    private readonly keys: ConnectorKeyRepository,
  ) {}

  async issue(connectorId: string) {
    const connector = await this.connectors.get(connectorId);
    if (connector.transport === 'builtin')
      throw new NoSuchConnectorError(connectorId);
    const key = newKey();
    const { id } = await this.keys.add(connector.id, hashOfKey(key));
    return { id, key };
  }

  async list(connectorId: string) {
    await this.connectors.get(connectorId);
    return this.keys.ofConnector(connectorId);
  }

  async revoke(connectorId: string, keyId: string) {
    if (!(await this.keys.revoke(connectorId, keyId, new Date())))
      throw new NoSuchKeyError(keyId);
  }

  // the connector a key not revoked is of, null for any other text
  connectorOf(key: string) {
    if (!key.startsWith(KEY_PREFIX)) return Promise.resolve(null);
    return this.keys.connectorOf(hashOfKey(key));
  }
}
