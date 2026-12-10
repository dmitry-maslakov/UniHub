import { createHash, randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { FileStore } from '@tus/file-store';
import {
  EVENTS,
  Server,
  TUS_RESUMABLE,
  type ServerOptions,
  type Upload,
} from '@tus/server';
import type { Redis } from 'ioredis';
import { DomainError, type DomainErrorKind } from '@app/kernel';
import { userIdOf } from '../../identity/contracts.js';
import { REDIS } from '../../platform/redis/redis.module.js';
import { BlobStore } from '../../storage/contracts.js';
import { Uploads } from '../application/uploads.js';
import type { FileMeta } from '../domain/tree.js';
import { uploadsConfig } from '../uploads.config.js';

// the route tus serves, the global prefix's included
export const TUS_PATH = '/api/me/uploads';

// the Item id an upload became, in the answer to its last PATCH
export const ITEM_HEADER = 'Upload-Item';

type TusRequest = Parameters<NonNullable<ServerOptions['onUploadCreate']>>[0];

// the HTTP status of each kind of domain error, as the app's own filter
// answers it (platform/errors); tus answers a hook's refusal itself
const STATUS: Record<DomainErrorKind, number> = {
  'not-found': 404,
  conflict: 409,
  invalid: 400,
  unprocessable: 422,
  unavailable: 503,
};

// a domain error as tus answers a hook's refusal: its status, and a body
// as the app's other errors have, its reason as `code`
const refusal = (error: unknown) => {
  if (!(error instanceof DomainError)) return error;
  const status_code = STATUS[error.kind];
  return {
    status_code,
    body: JSON.stringify({
      statusCode: status_code,
      message: error.message,
      code: error.reason,
    }),
  };
};

// The signed-in user of a tus request: the guard put them on the Node
// request it wraps
const userOf = (req: TusRequest) =>
  userIdOf(
    req.runtime!.node!.req as IncomingMessage & { user?: { id: string } },
  );

// An upload's id begins with a mark of its user's, so a user reaches their
// own uploads alone and their unfinished ones are counted by name
const markOf = (userId: string) =>
  `${createHash('sha256').update(userId).digest('hex').slice(0, 16)}-`;

// An upload that finished, as it's kept a while for a client that lost the
// answer: its size and the Item id it became
interface Finished {
  size: number;
  item: string;
}

const finishedKey = (id: string) => `uploads:finished:${id}`;

// what an upload's metadata said of its file, as begin checked it
const metaOf = ({ metadata, size }: Upload): FileMeta => ({
  name: metadata!.name!,
  ...(metadata?.type && { type: metadata.type }),
  ...(metadata?.parent && { parent: metadata.parent }),
  sha256: metadata!.sha256!,
  size: size!,
});

// The tus server of the user's uploads (README, Uploads), @tus/server
// with its FileStore under UPLOADS_PATH: an upload's bytes come in parts,
// each a PATCH, and one cut goes on from where it was. Its metadata names
// the file (`name`, `filename` too), its media type (`type`, `filetype`),
// its folder (`parent`, an Item id) and its sha256 (`sha256`), which the
// client hashed: refused before the bytes come if it won't fit (Uploads'
// begin), and once they're in, the item and its bytes written as a run of
// the user's connection (finish), the bytes let go of once it's answered
// (POST_FINISH: the last PATCH's, or the POST's when the bytes came with
// it, a file of none among them). A finish asked for again while it goes
// (a final PATCH sent again) waits for it, and one that finished is
// answered as done, with the same Upload-Item, for UPLOADS_EXPIRE_HOURS:
// no upload makes a second item. Same origin
// only: no CORS header is sent, and tus' own headers (Tus-Resumable) mean
// another site's page can't send one without a preflight. One instance
// keeps its locks in memory (MemoryLocker), as the hub runs one API.
@Injectable()
export class TusUploads {
  private readonly logger = new Logger(TusUploads.name);
  private readonly store: FileStore;
  // the finishes going in this process, by upload id; tus' locks are this
  // process's too (one API)
  private readonly finishing = new Map<string, Promise<string>>();
  readonly server: Server;

  constructor(
    private readonly uploads: Uploads,
    blobs: BlobStore,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(uploadsConfig.KEY)
    private readonly config: ConfigType<typeof uploadsConfig>,
  ) {
    this.store = new FileStore({
      directory: config.location,
      expirationPeriodInMilliseconds: config.expireMs,
    });
    this.server = new Server({
      path: TUS_PATH,
      datastore: this.store,
      relativeLocation: true,
      allowedOrigins: [],
      exposedHeaders: [ITEM_HEADER],
      maxSize: blobs.maxBytes,
      namingFunction: (req) =>
        markOf(userOf(req)) + randomBytes(16).toString('hex'),
      onIncomingRequest: async (req, id) => {
        // a new one's id is the user's: namingFunction made it
        if (req.method !== 'POST' && !id.startsWith(markOf(userOf(req))))
          throw { status_code: 404, body: 'Not found\n' };
      },
      onUploadCreate: async (req, upload) => {
        const userId = userOf(req);
        const m = upload.metadata ?? {};
        try {
          const file = await this.uploads.begin(
            userId,
            {
              name: m.name ?? m.filename ?? undefined,
              type: m.type ?? m.filetype ?? undefined,
              parent: m.parent ?? undefined,
              sha256: m.sha256 ?? undefined,
              size: upload.size,
            },
            {
              maxFileBytes: blobs.maxBytes,
              unfinished: await this.unfinished(userId),
              maxUnfinished: config.maxUnfinished,
            },
          );
          return {
            metadata: {
              name: file.name,
              type: file.type ?? null,
              parent: file.parent ?? null,
              sha256: file.sha256,
            },
          };
        } catch (error) {
          throw refusal(error);
        }
      },
      onUploadFinish: async (req, upload) => {
        try {
          const item = await this.finish(userOf(req), upload);
          return { headers: { [ITEM_HEADER]: item } };
        } catch (error) {
          // refused: its bytes go now, the client uploads it again
          await this.store.remove(upload.id).catch(() => undefined);
          throw refusal(error);
        }
      },
    });
    // the bytes of a finished upload, once its answer is written
    this.server.on(EVENTS.POST_FINISH, (_req, _res, upload) => {
      this.store.remove(upload.id).catch(() => undefined);
    });
  }

  // its item, once per upload however often it's asked
  private finish(userId: string, upload: Upload) {
    let going = this.finishing.get(upload.id);
    if (!going) {
      going = (async () => {
        const kept = await this.finished(upload.id);
        if (kept) return kept.item;
        const item = await this.uploads.finish(userId, metaOf(upload), () =>
          this.store.read(upload.id),
        );
        const done: Finished = { size: upload.size!, item };
        await this.redis.set(
          finishedKey(upload.id),
          JSON.stringify(done),
          'PX',
          this.config.expireMs,
        );
        return item;
      })().finally(() => this.finishing.delete(upload.id));
      this.finishing.set(upload.id, going);
    }
    return going;
  }

  private async finished(id: string): Promise<Finished | null> {
    const kept = await this.redis.get(finishedKey(id));
    return kept === null ? null : (JSON.parse(kept) as Finished);
  }

  // A HEAD or PATCH of an upload of the user's that finished: answered as
  // done, its whole length in and the item it became, true; false for any
  // other, which tus answers
  async answerFinished(
    userId: string,
    id: string,
    method: 'HEAD' | 'PATCH',
    res: ServerResponse,
  ) {
    if (!id.startsWith(markOf(userId))) return false;
    const done = await this.finished(id);
    if (!done) return false;
    res.writeHead(method === 'HEAD' ? 200 : 204, {
      'Tus-Resumable': TUS_RESUMABLE,
      'Upload-Offset': String(done.size),
      ...(method === 'HEAD' && {
        'Upload-Length': String(done.size),
        'Cache-Control': 'no-store',
      }),
      [ITEM_HEADER]: done.item,
    });
    res.end();
    return true;
  }

  handle(req: IncomingMessage, res: ServerResponse) {
    return this.server.handle(req, res);
  }

  // the user's uploads begun and not finished: a finished one's bytes are
  // let go of as it finishes
  private async unfinished(userId: string) {
    const mark = markOf(userId);
    const names = await readdir(this.config.location).catch(() => []);
    return names.filter((n) => n.startsWith(mark) && n.endsWith('.json'))
      .length;
  }

  // uploads past UPLOADS_EXPIRE_HOURS, where the background work runs (the
  // scheduler's options): the API and the worker share the folder
  @Cron(CronExpression.EVERY_HOUR, { name: 'uploads-expired' })
  async cleanUp() {
    try {
      const gone = await this.server.cleanUpExpiredUploads();
      if (gone) this.logger.log(`${gone} unfinished uploads expired`);
    } catch (err) {
      this.logger.error(
        'cleaning expired uploads failed',
        (err as Error).stack,
      );
    }
  }
}
