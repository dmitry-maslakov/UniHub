import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import {
  ManifestError,
  validateManifest,
  type Manifest,
} from '@app/connector-kit';
import {
  ConnectorRepository,
  DEFAULT_TRAITS,
  kindsFor,
  trustOf,
  usableBy,
  type ConnectorEntry,
} from '../domain/connector.js';
import {
  ConnectorExistsError,
  InvalidManifestError,
  NoSuchConnectorError,
} from '../domain/errors.js';
import { ConnectorAnnouncedEvent } from '../domain/events.js';
import type { OwnerType } from '../domain/owner.js';
import { BuiltinConnectors } from './ports.js';

// a connector as it's offered to someone: the kinds they may connect
export interface OfferedConnector {
  connector: ConnectorEntry;
  kinds: Manifest['kinds'];
}

// The connectors there are (connectors-v3.md, §2): the built-in ones,
// found in the hub's process and trusted, and the external ones the
// operator registered (trusted) or a user brought (personal, theirs
// alone). The hub reads nothing of what a connector is for: its manifest
// names its kinds, who may own them and their fields.
@Injectable()
export class Connectors implements OnApplicationBootstrap {
  constructor(
    private readonly connectors: ConnectorRepository,
    private readonly builtin: BuiltinConnectors,
    private readonly events: EventBus,
  ) {}

  // The built-in ones kept as found, so connections can name them, as
  // they declare themselves: trusted, or personal for a perUser one. Two
  // of one name, or a manifest that isn't one, keep the app from starting
  async onApplicationBootstrap() {
    const found = (await this.builtin.found()).map(({ manifest, traits }) => ({
      manifest: validateManifest(manifest),
      traits,
    }));
    const seen = new Set<string>();
    for (const { manifest } of found) {
      if (seen.has(manifest.connector))
        throw new Error(
          `two built-in connectors are named "${manifest.connector}"`,
        );
      seen.add(manifest.connector);
    }
    await this.connectors.saveBuiltin(
      found.map(({ manifest, traits }) => ({
        id: manifest.connector,
        transport: 'builtin',
        trust: trustOf(traits),
        url: null,
        ownerUserId: null,
        ...traits,
        manifest,
      })),
    );
  }

  // the connector, if the user may use it; NoSuchConnectorError otherwise
  async usable(id: string, userId: string) {
    const connector = await this.connectors.find(id);
    if (!connector || !usableBy(connector, userId))
      throw new NoSuchConnectorError(id);
    return connector;
  }

  // NoSuchConnectorError for none of that name
  async get(id: string) {
    const connector = await this.connectors.find(id);
    if (!connector) throw new NoSuchConnectorError(id);
    return connector;
  }

  // What a user may connect as themselves, or (an admin) for a group. A
  // perUser connector's connection is the hub's to make, so a user gets it
  // with no kind to connect: listed for its name alone (a course's sources)
  async offered(userId: string, ownerType: OwnerType) {
    const offered: OfferedConnector[] = [];
    for (const connector of await this.connectors.all()) {
      if (!usableBy(connector, userId)) continue;
      if (connector.perUser) {
        if (ownerType === 'user' && connector.manifest)
          offered.push({ connector, kinds: [] });
        continue;
      }
      const kinds = kindsFor(connector, ownerType);
      if (kinds.length) offered.push({ connector, kinds });
    }
    return offered;
  }

  all() {
    return this.connectors.all();
  }

  // An operator's connector, reached over gRPC or HTTP and trusted; it
  // makes connections once it has described or announced itself
  async register(id: string, transport: 'grpc' | 'http', url: string | null) {
    if (await this.connectors.find(id)) throw new ConnectorExistsError(id);
    await this.connectors.add({
      id,
      transport,
      trust: 'trusted',
      url,
      ownerUserId: null,
      ...DEFAULT_TRAITS,
      manifest: null,
    });
  }

  // What an external connector says it is (Describe, Announce): checked,
  // and of its own name only, then told. InvalidManifestError for one
  // that isn't
  async announce(id: string, manifest: Manifest) {
    const connector = await this.get(id);
    let checked: Manifest;
    try {
      checked = validateManifest(manifest);
    } catch (error) {
      if (error instanceof ManifestError)
        throw new InvalidManifestError(error.issues);
      throw error;
    }
    if (checked.connector !== connector.id || connector.transport === 'builtin')
      throw new NoSuchConnectorError(checked.connector);
    await this.connectors.saveManifest(id, checked, new Date());
    this.events.publish(new ConnectorAnnouncedEvent(id));
  }
}
