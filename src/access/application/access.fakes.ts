import type { FakeBus } from '../../../test/fake-bus.js';
import type { CourseDto, Reader, TopItemDto } from '../../catalog/contracts.js';
import { Readable } from './readable.js';
import { AccessScope, type AccessScopes } from './scope.js';

// What access's use cases are checked on: Readable over a fake bus, each
// user's scope their own connection alone (`<user>-c`), so an answer of the
// bus can tell users apart by the reader it's asked with. Who reads what is
// scope.spec's and catalog's; here it's only passed along.

export const NOW = new Date('2026-12-09T12:00:00Z');

export const connectionOf = (userId: string) => `${userId}-c`;

const scopes = {
  of: async (userId: string) =>
    AccessScope.of({
      userId,
      admin: false,
      connections: [
        {
          id: connectionOf(userId),
          ownerType: 'user',
          status: 'active',
          expiresAt: null,
          epoch: 0,
        },
      ],
      subscribed: [],
      sets: [],
      grantRoots: [],
      at: NOW,
    }),
} as unknown as AccessScopes;

export const readableOn = (bus: FakeBus) => new Readable(bus.queries, scopes);

// the user a reader is of
export const userOf = ({ scope }: Reader) =>
  scope.all ? null : (scope.connectionIds[0]?.slice(0, -2) ?? null);

export const topItem = (
  itemId: string,
  more: Partial<TopItemDto> = {},
): TopItemDto => ({
  itemId,
  space: 'canvas',
  key: `canvas.example/course:${itemId}`,
  title: itemId,
  url: null,
  connectorId: 'canvas',
  tier: 0,
  year: null,
  ...more,
});

export const courseOf = (
  slug: string,
  tops: TopItemDto[],
  id: string | null = null,
): CourseDto => ({ id, slug, name: slug.toUpperCase(), tops });
