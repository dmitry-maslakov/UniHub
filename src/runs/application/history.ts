import { Injectable } from '@nestjs/common';
import { NoRunnableConnectionError } from '../domain/errors.js';
import type { RunStatus } from '../domain/run.js';
import { RunConnections } from '../infrastructure/connections.adapter.js';
import { RunHistory } from '../infrastructure/prisma-run.repository.js';

// What runs a connection had and how they went: its status is its last
// run's. A user sees the runs of the connections they read through (their
// own and their groups'), an admin every run.
@Injectable()
export class RunViews {
  constructor(
    private readonly history: RunHistory,
    private readonly connections: RunConnections,
  ) {}

  // NoRunnableConnectionError for a connection the user doesn't read
  // through
  async ofConnection(userId: string, connectionId: string, limit: number) {
    if (!(await this.connections.readableBy(userId)).includes(connectionId))
      throw new NoRunnableConnectionError(connectionId);
    return this.history.ofConnection(connectionId, limit);
  }

  all(filter: { connectionId?: string; status?: RunStatus; limit: number }) {
    return this.history.recent(filter);
  }
}
