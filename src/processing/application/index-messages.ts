import { Injectable, Optional } from '@nestjs/common';
import {
  CONTENT_REFERENCED,
  CONTENT_UNREFERENCED,
  TEXT_REFERENCED,
  type Message,
} from '@app/plugin-sdk';
import type { RecordRef } from '../domain/records.js';
import { TextIndexQueue } from './ports.js';

// the records a message changed: bytes named, their title; bytes no link
// names, their title and tree, which go; a text named, its record and its
// title (the links' titles naming it: an announcement found by its title)
export function recordsOf(message: Message): RecordRef[] {
  const { hash } = message.payload;
  switch (message.topic) {
    case CONTENT_REFERENCED:
      return [{ kind: 'title', id: hash }];
    case CONTENT_UNREFERENCED:
      return [
        { kind: 'title', id: hash },
        { kind: 'tree', id: hash },
      ];
    case TEXT_REFERENCED:
      return [
        { kind: 'text', id: hash },
        { kind: 'title', id: hash },
      ];
  }
}

// What the search index makes of a message the plugins get too: a job for
// each record it changed, under the message's id, so one the relay
// publishes again is queued once. None with search off.
@Injectable()
export class IndexMessages {
  constructor(
    // none when search is off
    @Optional() private readonly queue?: TextIndexQueue,
  ) {}

  async publish(messageId: string, message: Message) {
    for (const record of recordsOf(message))
      await this.queue?.enqueueRecord(record, messageId);
  }
}
