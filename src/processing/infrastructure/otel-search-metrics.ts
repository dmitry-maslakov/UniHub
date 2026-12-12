import { Inject, Injectable } from '@nestjs/common';
import type { Histogram, Meter } from '@opentelemetry/api';
import { METER } from '../../platform/metrics/metrics.module.js';
import { SearchMetrics, type SearchOutcome } from '../application/ports.js';

// a search waits up to 5 s for the index
const BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

@Injectable()
export class OtelSearchMetrics extends SearchMetrics {
  private readonly duration: Histogram;

  constructor(@Inject(METER) meter: Meter) {
    super();
    this.duration = meter.createHistogram('unihub.search.duration_seconds', {
      description: 'how long a search took, by whether it answered',
      unit: 's',
      advice: { explicitBucketBoundaries: BUCKETS },
    });
  }

  searched(outcome: SearchOutcome, seconds: number) {
    this.duration.record(seconds, { outcome });
  }
}
