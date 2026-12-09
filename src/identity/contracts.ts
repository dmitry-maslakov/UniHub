// the only file other modules import from identity
export { IdentityModule } from './identity.module.js';
export {
  CreateGroupCommand,
  GrantCourseAccessCommand,
  RevokeCourseAccessCommand,
  UpdateGroupCommand,
} from './application/commands.js';
export {
  GroupEpochQuery,
  GroupsOfUserQuery,
  CountCourseReadersQuery,
  IsAdminQuery,
  ListCourseReadersQuery,
  ListGroupsQuery,
  StandingQuery,
  type CourseReaderDto,
} from './application/queries.js';
export { ALL_GROUP } from './domain/groups.js';
export {
  GroupMembershipChangedEvent,
  UserDeletedEvent,
} from './domain/events.js';
export type { Standing } from './domain/standing.js';
export { UnknownUserError } from './domain/errors.js';
export { ADMIN_ROLE } from './domain/reader.js';
export { McpAuth } from './infrastructure/http/agent.guard.js';
export { HubPages, TrustedOrigins } from './infrastructure/mcp-settings.js';
export { FreshSession } from './infrastructure/http/fresh-session.guard.js';
// @AllowAnonymous() for a route anyone may call, signed in or not (health);
// @Roles([ADMIN_ROLE]) for one only admins may
export { AllowAnonymous, Roles } from '@thallesp/nestjs-better-auth';
export {
  CurrentUserId,
  userIdOf,
} from './infrastructure/http/current-user-id.js';
