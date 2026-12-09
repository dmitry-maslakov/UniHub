import type { AccessibleConnection } from '../../connections/contracts.js';

type Source = Pick<AccessibleConnection, 'readable'>;

// Why a user reads no course, in words an agent can pass on (MCP's
// list_courses): no connection, theirs or their groups', that they read
// through, and where to connect one. Null for anything else (a connection
// still on its first run, a grant taken back): nothing the agent should
// guess at.
export function noCoursesNote(
  connections: readonly Source[],
  sourcesUrl: string,
): string | null {
  if (connections.some(({ readable }) => readable)) return null;
  return `No courses: the user hasn't connected a source yet. They can at ${sourcesUrl}.`;
}
