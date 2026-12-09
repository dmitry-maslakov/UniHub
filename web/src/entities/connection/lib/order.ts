import type { Schemas } from '@/shared/api';

type Status = Schemas['ConnectionResponse']['status'];

// the ones that need the owner first
const RANK: Record<Status, number> = { rejected: 0, disabled: 1, active: 2 };
const byName = new Intl.Collator('und', { numeric: true });

// Connections whose credential the source refused first, so they aren't
// missed, then the rest by name; a connection is never ordered by what
// the hub holds of it
export const orderConnections = <
  T extends { status: Status; label: string; connector: string },
>(
  connections: readonly T[],
) =>
  connections.toSorted(
    (a, b) =>
      RANK[a.status] - RANK[b.status] ||
      byName.compare(a.connector, b.connector) ||
      byName.compare(a.label, b.label),
  );
