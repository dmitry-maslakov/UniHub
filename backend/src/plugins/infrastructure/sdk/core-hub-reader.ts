import { Injectable } from '@nestjs/common';
import { HubReader, type ContentHash } from '@app/plugin-sdk';
import { RecordReads } from '../../../catalog/contracts.js';
import { BlobStore } from '../../../storage/contracts.js';
import { courseView, fileView, itemView } from './views.js';

// what plugins can read
@Injectable()
export class CoreHubReader extends HubReader {
  constructor(
    private readonly records: RecordReads,
    private readonly blobs: BlobStore,
  ) {
    super();
  }

  async course(id: string) {
    const course = await this.records.course(id);
    return course && courseView(course);
  }

  async item(id: string) {
    const item = await this.records.item(id);
    return item && itemView(item);
  }

  async file(id: string) {
    const file = await this.records.file(id);
    return file && fileView(file);
  }

  // async, so whatever the store throws (a hash that isn't one, cast past
  // the type) rejects like any other failure
  async content(hash: ContentHash) {
    return this.blobs.get(hash);
  }
}
