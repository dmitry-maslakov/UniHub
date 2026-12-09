import { Inject, Injectable } from '@nestjs/common';
import type { Counter, Gauge, Meter } from '@opentelemetry/api';
import { METER } from '../../platform/metrics/metrics.module.js';
import { RunMetrics } from '../application/ports.js';
import type { RunStatus } from '../domain/run.js';

// Runs counted by connector and how they ended, and when each connector's
// run last succeeded, in this process (none since it started, until one
// does). Never by connection: its owner may be a person.
@Injectable()
export class OtelRunMetrics extends RunMetrics {
  private readonly runs: Counter;
  private readonly lastSuccess: Gauge;

  constructor(@Inject(METER) meter: Meter) {
    super();
    this.runs = meter.createCounter('unihub.runs', {
      description:
        "connections' runs by connector, as they ended: succeeded, partial, failed or cancelled",
    });
    this.lastSuccess = meter.createGauge(
      'unihub.runs.last_success_timestamp_seconds',
      {
        description: "when a connector's run last succeeded, in Unix seconds",
        unit: 's',
      },
    );
  }

  ended(connector: string, status: RunStatus) {
    this.runs.add(1, { connector, status });
    if (status === 'succeeded')
      this.lastSuccess.record(Date.now() / 1000, { connector });
  }
}
