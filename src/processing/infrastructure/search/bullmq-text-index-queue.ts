import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { again, ahead, once } from '../../../platform/queues/job-ids.js';
import { TextIndexQueue } from '../../application/ports.js';
import { refId, type RecordRef } from '../../domain/records.js';
import { keyId, type RepresentationKey } from '../../domain/representation.js';
import {
  INDEX,
  SEARCH_INDEX_QUEUE,
  type IndexJob,
} from './search-index.queue.js';

// a record's job holds its ref alone, whatever else the caller's has
const jobOf = ({ kind, id }: RecordRef) =>
  ({ record: { kind, id } }) as IndexJob;

@Injectable()
export class BullmqTextIndexQueue extends TextIndexQueue {
  constructor(
    @InjectQueue(SEARCH_INDEX_QUEUE) private readonly queue: Queue<IndexJob>,
  ) {
    super();
  }

  async enqueue(key: RepresentationKey) {
    const id = keyId(key);
    await ahead(this.queue, id, await this.queue.add(INDEX, { key }, once(id)));
  }

  async requeue(key: RepresentationKey) {
    await this.queue.add(INDEX, { key }, again(keyId(key)));
  }

  async enqueueRecord(ref: RecordRef, change: string) {
    const id = `${refId(ref)}__${change}`;
    await ahead(
      this.queue,
      id,
      await this.queue.add(INDEX, jobOf(ref), once(id)),
    );
  }

  async requeueRecord(ref: RecordRef) {
    await this.queue.add(INDEX, jobOf(ref), again(refId(ref)));
  }
}
