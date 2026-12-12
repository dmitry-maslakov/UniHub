// The only file other modules import from runs: what a transport needs to
// serve a connector's calls (connectors-v3.md, §8), the Connect handler
// the HTTP app mounts, and the transport's settings (a built-in connector's
// call takes as long as one may). Not the module itself: AppModule imports
// it from its own file.
export { Runs } from './application/runs.js';
export { UserRuns } from './application/user-runs.js';
export {
  RunSessions,
  type RunSession,
  type SessionFinish,
} from './application/run-sessions.js';
export {
  ConnectionInactiveError,
  NoRunnableConnectionError,
  RunActiveError,
  RunLostError,
} from './domain/errors.js';
export {
  CONNECT_PATH,
  ConnectExpress,
} from './infrastructure/transport/connect-express.js';
export { transportConfig } from './infrastructure/transport/transport.config.js';
