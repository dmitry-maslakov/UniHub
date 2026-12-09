// The only file other modules import from runs: what a transport needs to
// serve a connector's calls (connectors-v3.md, §8). Not the module itself:
// AppModule imports it from its own file.
export { Runs } from './application/runs.js';
export {
  RunSessions,
  type RunLease,
  type RunSession,
  type SessionFinish,
} from './application/run-sessions.js';
export {
  ConnectionInactiveError,
  NoRunnableConnectionError,
  RunActiveError,
  RunLostError,
} from './domain/errors.js';
