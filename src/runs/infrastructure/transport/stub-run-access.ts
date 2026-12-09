import { UnavailableError } from '@app/kernel';
import { RunAccess } from '../../application/run-access.js';

class RunsNotReadyError extends UnavailableError {
  readonly reason = 'RUNS_NOT_READY';

  constructor() {
    super('the run queue is not there yet');
  }
}

// Stands in for the run queue (connectors-v3-plan.md, step 6) till it
// lands: no run is handed out, no token is any run's. The runs module
// provides the real RunAccess in its place.
export class StubRunAccess extends RunAccess {
  async next(
    _connectorId: string,
    _waitSeconds: number,
    _signal: AbortSignal,
  ): Promise<null> {
    return null;
  }

  async connections(): Promise<[]> {
    return [];
  }

  async open(): Promise<never> {
    throw new RunsNotReadyError();
  }

  async resolve(): Promise<null> {
    return null;
  }

  async renew(): Promise<void> {}

  async expectState(): Promise<void> {}
}
