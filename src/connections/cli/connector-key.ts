import type { INestApplicationContext } from '@nestjs/common';
import { ConnectorKeys } from '../application/keys.js';

const USAGE =
  'usage: npm run connector:key -- <connector> [list | revoke <id>]';

// npm run connector:key -- <connector>: a key for an external connector,
// printed this once (the hub keeps only its hash), for the operator to
// hand it. `list` prints its keys, `revoke <id>` ends one. The connector
// must be registered (connections:seed)
export async function connectorKey(
  app: INestApplicationContext,
  [connectorId, action, keyId]: string[],
) {
  const keys = app.get(ConnectorKeys);
  if (connectorId && action === undefined) {
    const { id, key } = await keys.issue(connectorId);
    console.log(`key ${id} of connector "${connectorId}":\n${key}`);
  } else if (connectorId && action === 'list' && keyId === undefined) {
    for (const { id, createdAt, revokedAt } of await keys.list(connectorId))
      console.log(id, createdAt.toISOString(), revokedAt ? 'revoked' : '');
  } else if (connectorId && action === 'revoke' && keyId) {
    await keys.revoke(connectorId, keyId);
    console.log(`key ${keyId} of connector "${connectorId}" revoked`);
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
}
