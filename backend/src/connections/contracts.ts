// The only file other modules import from connections
export { ConnectionsModule } from './connections.module.js';
export { ConnectionReads } from './application/connection-reads.js';
export { Connectors } from './application/connectors.js';
export { ConnectorKeys } from './application/keys.js';
export { CourseSettings } from './application/course-settings.js';
export { CoursePlacements } from './application/course-placements.js';
export { OwnConnections } from './application/own-connections.js';
export {
  type AccessibleConnection,
  type ConnectionSummary,
  type OwnConnection,
  type RunConnection,
  type RunConnector,
} from './application/queries.js';
export { ConnectorTransport } from './application/ports.js';
export { transportConfig } from './transport.config.js';
export type { ConnectorEntry } from './domain/connector.js';
export {
  COURSE_MODES,
  type CourseKey,
  type CourseMode,
  type CourseSetting,
} from './domain/course-settings.js';
export type { CoursePlacement } from './domain/course-placements.js';
export { ConnectionRemovedEvent, RunRequestedEvent } from './domain/events.js';
export {
  ConnectorUnavailableError,
  NoSuchConnectionError,
} from './domain/errors.js';
export {
  BuiltinConnector,
  type InProcessConnector,
} from './infrastructure/in-process/builtin-connector.js';
