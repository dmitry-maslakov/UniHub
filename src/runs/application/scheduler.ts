import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { hubStarts, scheduleOf } from '../domain/runner.js';
import { runsConfig } from '../runs.config.js';
import { ConnectionsPort, RunSchedules } from './ports.js';

// The hub's schedule of runs (connectors-v3.md, §8): each connection of a
// connector the hub starts runs every RUN_EVERY_MINUTES, at an offset its
// id gives, so a connector's connections spread over the period. A
// connection that reads nothing now keeps its schedule; its runs are
// skipped till it's configured again.
@Injectable()
export class RunScheduler {
  constructor(
    private readonly schedules: RunSchedules,
    private readonly connections: ConnectionsPort,
    @Inject(runsConfig.KEY)
    private readonly config: ConfigType<typeof runsConfig>,
  ) {}

  // the connection's schedule, as its connector has it: none for one that
  // starts its own runs, or a connection gone
  async follow(connectionId: string) {
    const connection = await this.connections.connection(connectionId);
    const runner =
      connection && (await this.connections.runner(connection.connectorId));
    if (runner && hubStarts(runner))
      await this.schedules.set(
        connectionId,
        scheduleOf(connectionId, this.config.everyMs),
      );
    else await this.schedules.remove(connectionId);
  }

  // The schedules of the connector's connections, as its manifest has it
  // now: it may have just described itself, or changed who starts its runs
  async followConnector(connectorId: string) {
    const runner = await this.connections.runner(connectorId);
    const starts = runner !== null && hubStarts(runner);
    for (const { id } of await this.connections.connectionsOf(connectorId))
      if (starts)
        await this.schedules.set(id, scheduleOf(id, this.config.everyMs));
      else await this.schedules.remove(id);
  }

  forget(connectionId: string) {
    return this.schedules.remove(connectionId);
  }

  // Every connection the hub starts runs of, scheduled; the schedules of
  // the others (connections gone, connectors that start their own) gone
  async reconcile() {
    const ids: string[] = [];
    for (const runner of await this.connections.runners())
      if (hubStarts(runner))
        for (const { id } of await this.connections.connectionsOf(runner.id))
          ids.push(id);
    await this.schedules.keepOnly(ids);
    for (const id of ids)
      await this.schedules.set(id, scheduleOf(id, this.config.everyMs));
  }
}
