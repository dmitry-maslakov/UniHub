import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { JsonObject } from '@bufbuild/protobuf';
import {
  RunContext,
  runConnector,
  type RunConnection as SdkConnection,
} from '@app/plugin-sdk';
import type { Json } from '@app/kernel';
import { RunWriter } from '../../catalog/contracts.js';
import { runState } from '../domain/run.js';
import { runsConfig } from '../runs.config.js';
import { InProcessRunPort } from './in-process-port.js';
import { RunSessions } from './run-sessions.js';
import { Runs } from './runs.js';
import { BuiltinRunners } from '../infrastructure/in-process/sdk-builtin-runners.js';
import type { RunConnection, RunJob } from './run-types.js';

const sdkConnection = (c: RunConnection): SdkConnection => ({
  id: c.id,
  kind: c.kind,
  settings: c.settings as Record<string, Json>,
  secrets: c.secrets as JsonObject as Record<string, string>,
  state: runState(c.state) as Json | null,
});

// A built-in connector's runs, in the hub's process (connectors-v3.md, §8):
// the job taken, its run handed to the connector with the same RunContext
// a connector over the network gets, over the writer in process. A run
// going past RUN_TIMEOUT_MINUTES is stopped, and failed; the next one goes
// on from the state its last finished run saved.
@Injectable()
export class Executor {
  constructor(
    private readonly runs: Runs,
    private readonly sessions: RunSessions,
    private readonly writer: RunWriter,
    private readonly builtin: BuiltinRunners,
    @Inject(runsConfig.KEY)
    private readonly config: ConfigType<typeof runsConfig>,
  ) {}

  // The job's run, till it finishes. Rejects, with the run as it was, when
  // `signal` aborts first (the hub let go of the job: at shutdown, or its
  // lock lost): the caller puts the job back. Any other error ends the run
  // failed, unless its Finish got through
  async execute(connectorId: string, job: RunJob, signal: AbortSignal) {
    const taken = await this.runs.take(connectorId, job);
    if (!taken) return;
    const connector = this.builtin.find(connectorId);
    if (!connector) {
      await this.runs.broke(
        connectorId,
        job.runId,
        'no built-in connector of that name runs here',
      );
      return;
    }
    // its lease is the worker's job lock
    const session = { ctx: taken.ctx, connectorId };
    const run = new RunContext(
      sdkConnection(taken.connection),
      new InProcessRunPort(this.writer, this.sessions, session),
      AbortSignal.any([signal, AbortSignal.timeout(this.config.timeoutMs)]),
    );
    try {
      await runConnector(connector, run);
    } catch (error) {
      if (signal.aborted) throw error;
      const timedOut = run.signal.aborted;
      await this.runs.broke(
        connectorId,
        job.runId,
        timedOut
          ? `stopped past ${this.config.timeoutMs / 60_000} minutes`
          : String((error as Error).message ?? error),
      );
      if (!timedOut) throw error;
    }
  }
}
