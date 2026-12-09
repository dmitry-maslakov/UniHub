import type { INestApplicationContext } from '@nestjs/common';
import { ConnectorKeys } from '../application/keys.js';

// npm run connector:key -- <connector>: a key for an external connector,
// printed this once (the hub keeps only its hash), for the operator to
// hand it. The connector must be registered (POST /api/admin/connectors)
export async function issueConnectorKey(
  app: INestApplicationContext,
  connectorId: string | undefined,
) {
  if (!connectorId) {
    console.error('usage: npm run connector:key -- <connector>');
    process.exitCode = 2;
    return;
  }
  const { id, key } = await app.get(ConnectorKeys).issue(connectorId);
  console.log(`key ${id} of connector "${connectorId}":\n${key}`);
}
