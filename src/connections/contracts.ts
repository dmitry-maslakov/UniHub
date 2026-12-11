// The only file other modules import from connections. Not the module
// itself: its controllers take access's limits, and access asks these
// queries, so the module here would make the two barrels load each other.
// AppModule imports it from its own file.
export {
  AccessibleConnectionsQuery,
  AnnounceManifestCommand,
  ConnectionsOfConnectorQuery,
  ConnectionsOfUserQuery,
  ConnectorOfKeyQuery,
  ConnectorQuery,
  ConnectorsQuery,
  EnsureOwnConnectionCommand,
  OwnConnectionQuery,
  CoursePlacementsOfQuery,
  CourseSettingsOfQuery,
  GroupConnectionsQuery,
  PushRunCommand,
  RejectConnectionCommand,
  RemoveCoursePlacementCommand,
  ResetCourseModeCommand,
  RunConnectionQuery,
  SetCourseModeCommand,
  SetCoursePlacementCommand,
  type AccessibleConnection,
  type ConnectionSummary,
  type OwnConnection,
  type RunConnection,
  type RunConnector,
} from './application/queries.js';
export { ConnectorTransport } from './application/ports.js';
export type { ConnectionStatus } from './domain/connection.js';
export type { ConnectorEntry } from './domain/connector.js';
export type {
  ConnectionView,
  GroupConnectionView,
} from './application/views.js';
export {
  COURSE_MODES,
  type CourseKey,
  type CourseMode,
  type CourseSetting,
} from './domain/course-settings.js';
export type {
  CoursePlacement,
  PlacementTarget,
} from './domain/course-placements.js';
export {
  ConnectionRemovedEvent,
  ConnectorAnnouncedEvent,
  RunRequestedEvent,
} from './domain/events.js';
export {
  ConnectorUnavailableError,
  NoSuchConnectionError,
} from './domain/errors.js';
export {
  BuiltinConnector,
  type InProcessConnector,
} from './infrastructure/in-process/builtin-connector.js';
