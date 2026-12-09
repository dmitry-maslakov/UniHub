import type { PortalId } from '@app/kernel';

// The portals whose connectors run outside the hub. The v1 gRPC ingest that
// served them is gone with the old write path; until runs (connectors-v3
// plan, steps 6 and 7) take connectors over, there are none.
export abstract class ExternalPortals {
  abstract portals(): PortalId[];
}

export class NoExternalPortals extends ExternalPortals {
  portals(): PortalId[] {
    return [];
  }
}
