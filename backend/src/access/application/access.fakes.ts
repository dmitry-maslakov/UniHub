import type {
  CourseDto,
  CourseReads,
  Reader,
  TopItemDto,
} from '../../catalog/contracts.js';
import type {
  CoursePlacements,
  CourseSettings,
} from '../../connections/contracts.js';
import { Readable } from './readable.js';
import { AccessScope, type AccessScopes } from './scope.js';

// What access's use cases are checked on: Readable over stand-ins for
// catalog's and connections' reads, each user's scope their own connection
// alone (`<user>-c`), so a stand-in can tell users apart by the reader it's
// asked with. Who reads what is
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
      sets: [],
      at: NOW,
    }),
} as unknown as AccessScopes;

// what the stand-ins answer; a user's settings and placements are none
// unless given
export interface ReadsOf {
  reads?: Partial<CourseReads>;
  settings?: Partial<CourseSettings>;
  placements?: Partial<CoursePlacements>;
}

export const readableOn = ({
  reads = {},
  settings = {},
  placements = {},
}: ReadsOf) =>
  new Readable(
    reads as CourseReads,
    { of: async () => [], ...settings } as CourseSettings,
    { of: async () => [], ...placements } as CoursePlacements,
    scopes,
  );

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
  ...more,
});

export const courseOf = (slug: string, tops: TopItemDto[]): CourseDto => ({
  slug,
  name: slug.toUpperCase(),
  tops,
});
