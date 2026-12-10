import { parseManifest, type Manifest } from '@app/connector-kit';
import type { ConnectorEntry } from './connector.js';

// Connectors for the unit specs.

// a manifest in its JSON form, with one kind of each owner unless told
export const manifest = (connector: string, kinds?: object[]): Manifest =>
  parseManifest({
    connector,
    title: connector,
    topType: 'course',
    initiator: 'RUN_INITIATOR_HUB',
    delivery: 'DELIVERY_PULL',
    kinds: kinds ?? [
      {
        id: 'token',
        title: 'With a token',
        fields: [
          {
            key: 'token',
            label: 'Token',
            type: 'FIELD_TYPE_TEXT',
            secret: true,
          },
        ],
      },
      { id: 'repos', title: 'Repositories', multiple: true },
      {
        id: 'wiki',
        title: 'A wiki',
        multiple: true,
        owners: ['OWNER_KIND_GROUP'],
      },
    ],
  });

export const builtin = (id: string, kinds?: object[]): ConnectorEntry => ({
  id,
  transport: 'builtin',
  trust: 'trusted',
  url: null,
  ownerUserId: null,
  perUser: false,
  confirms: true,
  manifest: manifest(id, kinds),
});

export const personal = (id: string, ownerUserId: string): ConnectorEntry => ({
  id,
  transport: 'http',
  trust: 'personal',
  url: 'https://connector.example.org',
  ownerUserId,
  perUser: false,
  confirms: true,
  manifest: manifest(id, [
    {
      id: 'mine',
      title: 'Mine',
      owners: ['OWNER_KIND_USER', 'OWNER_KIND_GROUP'],
    },
  ]),
});

// a built-in one every user connects for themselves (uploads, say): no
// owner, no sync runs to confirm its links
export const perUser = (id: string, kinds?: object[]): ConnectorEntry => ({
  ...builtin(id, kinds),
  trust: 'personal',
  perUser: true,
  confirms: false,
});
