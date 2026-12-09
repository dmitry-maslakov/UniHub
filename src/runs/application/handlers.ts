import { EventsHandler, type IEventHandler } from '@nestjs/cqrs';
import {
  ConnectionRemovedEvent,
  ConnectorAnnouncedEvent,
  RunRequestedEvent,
} from '../../connections/contracts.js';
import { Runs } from './runs.js';
import { RunScheduler } from './scheduler.js';

// A run asked for: queued, the connection's schedule set as it was just
// configured. The bus logs a failure; the schedule's next run asks again.
@EventsHandler(RunRequestedEvent)
export class RunRequestedHandler implements IEventHandler<RunRequestedEvent> {
  constructor(
    private readonly runs: Runs,
    private readonly scheduler: RunScheduler,
  ) {}

  async handle({ connectionId, trigger }: RunRequestedEvent) {
    if (trigger === 'configure') await this.scheduler.follow(connectionId);
    await this.runs.request(connectionId, trigger);
  }
}

// A connection gone, its runs with it (the database's cascade): its
// schedule goes too. A job of it left in a queue finds no run, and ends.
@EventsHandler(ConnectionRemovedEvent)
export class ConnectionRemovedHandler implements IEventHandler<ConnectionRemovedEvent> {
  constructor(private readonly scheduler: RunScheduler) {}

  handle({ connectionId }: ConnectionRemovedEvent) {
    return this.scheduler.forget(connectionId);
  }
}

// A connector described itself: its connections' schedules follow its
// manifest, which may have come after they were configured, or say now
// that another starts its runs
@EventsHandler(ConnectorAnnouncedEvent)
export class ConnectorAnnouncedHandler implements IEventHandler<ConnectorAnnouncedEvent> {
  constructor(private readonly scheduler: RunScheduler) {}

  handle({ connectorId }: ConnectorAnnouncedEvent) {
    return this.scheduler.followConnector(connectorId);
  }
}
