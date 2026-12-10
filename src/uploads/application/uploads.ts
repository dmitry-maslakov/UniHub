import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { NoSuchUploadError, NotATopFolderError } from '../domain/errors.js';
import {
  checkFile,
  checkParent,
  checkUnfinished,
  DEFAULT_FOLDER,
  fileEntry,
  folderEntry,
  FOLDER,
  MAX_BATCH,
  placed,
  titleOf,
  type Entry,
  type FileMeta,
  type Node,
} from '../domain/tree.js';
import {
  UploadCourses,
  UploadRuns,
  UploadSpaces,
  UploadTree,
  type OwnSpace,
} from './ports.js';

// what an upload said of its file when it began, as tus' metadata has it
export interface UploadRequest {
  name?: string;
  type?: string;
  parent?: string;
  sha256?: string;
  size?: number;
}

// The user's uploads (README, Uploads): folders made, renamed, moved and
// removed, files uploaded into them, a top folder shown in a course. Each
// write is a run of the user's uploads connection, through the catalog's
// RunWriter, so the catalog's events, processing and the search index
// follow as for any source. Items go by their Item ids, as every other
// route names them; the keys are the connector's own, which the hub gives.
@Injectable()
export class Uploads {
  constructor(
    private readonly spaces: UploadSpaces,
    private readonly tree: UploadTree,
    private readonly runs: UploadRuns,
    private readonly courses: UploadCourses,
  ) {}

  usage(userId: string) {
    return this.spaces.of(userId).then((space) => this.tree.usage(space));
  }

  // A file to come, checked before its bytes do: what it says of itself,
  // its folder, and that it fits the quota left and one file's largest,
  // with fewer than `maxUnfinished` uploads unfinished besides it
  async begin(
    userId: string,
    request: UploadRequest,
    limits: { maxFileBytes: number; unfinished: number; maxUnfinished: number },
  ): Promise<FileMeta> {
    checkUnfinished(limits.unfinished, limits.maxUnfinished);
    const space = await this.spaces.of(userId);
    const { bytes, maxBytes } = await this.tree.usage(space);
    const file = checkFile(request, maxBytes - bytes, limits.maxFileBytes);
    if (file.parent !== undefined)
      checkParent((await this.own(space, file.parent)).node);
    return file;
  }

  // A file whose bytes are in: its item, then its bytes (the hub hashes
  // them again; bytes that aren't the sha256 it named are refused, and its
  // item goes with them). In its folder, or the default one, made when
  // there's none. The Item id it is. Its folder is read in the run, as
  // every write reads what it writes on there, where the user's writes go
  // one at a time: one removed meanwhile is gone, not written into
  async finish(userId: string, file: FileMeta, bytes: () => Readable) {
    const space = await this.spaces.ensure(userId);
    const key = randomUUID();
    await this.runs.run(space.id, async (w) => {
      const parent = file.parent
        ? (await this.own(space, file.parent)).node
        : await this.tree.item(space.id, { key: DEFAULT_FOLDER.key });
      checkParent(parent);
      const entries: Entry[] = [];
      const folder: Node | Entry =
        parent ?? folderEntry(DEFAULT_FOLDER.key, DEFAULT_FOLDER.title, null);
      if (!parent) entries.push(folder as Entry);
      entries.push(fileEntry(key, file, folder, new Date()));
      await w.upsert(entries);
      try {
        await w.putBlob(file.sha256, bytes(), file.sha256);
      } catch (error) {
        await w.remove([key]);
        throw error;
      }
    });
    return this.idOf(space, key);
  }

  // a new folder, at the top or in another; its Item id
  async createFolder(userId: string, title: string, parentId?: string) {
    const name = titleOf(title);
    const space = await this.spaces.ensure(userId);
    const key = randomUUID();
    await this.runs.run(space.id, async (w) => {
      const parent = parentId ? (await this.own(space, parentId)).node : null;
      checkParent(parent);
      await w.upsert([folderEntry(key, name, parent)]);
    });
    return this.idOf(space, key);
  }

  // Renamed, moved (`parent` null: to the top, a folder alone), or both.
  // The item, its new folder and all under it are read in the run, so two
  // moves at once (A into B, B into A) see each other's: the second is
  // refused, as is a rename that would send a parent moved meanwhile
  async update(
    userId: string,
    itemId: string,
    change: { title?: string; parent?: string | null },
  ) {
    const title =
      change.title === undefined ? undefined : titleOf(change.title);
    const { space } = await this.own(await this.spaces.of(userId), itemId);
    await this.runs.run(space.id, async (w) => {
      const { node } = await this.own(space, itemId);
      const to =
        change.parent === undefined
          ? undefined
          : change.parent === null
            ? null
            : (await this.own(space, change.parent)).node;
      const subtree =
        to === undefined ? [node] : await this.tree.subtree(space.id, itemId);
      const entries = placed(subtree, to, title);
      // parents first, as the catalog takes them
      for (let i = 0; i < entries.length; i += MAX_BATCH)
        await w.upsert(entries.slice(i, i + MAX_BATCH));
    });
  }

  // a file, or a folder with all in it
  async remove(userId: string, itemId: string) {
    const { space } = await this.own(await this.spaces.of(userId), itemId);
    await this.runs.run(space.id, async (w) => {
      const { node } = await this.own(space, itemId);
      await w.remove([node.key]);
    });
  }

  // A folder at the top, shown in a course the user reads (for `year`, or
  // all of them), to them alone
  async show(
    userId: string,
    itemId: string,
    course: string,
    year: number | null,
  ) {
    await this.topFolder(userId, itemId);
    await this.courses.show(userId, itemId, course, year);
  }

  // out of the course it was shown in; false if it was in none
  async stop(userId: string, itemId: string) {
    await this.topFolder(userId, itemId);
    return this.courses.stop(userId, itemId);
  }

  private async topFolder(userId: string, itemId: string) {
    const { node } = await this.own(await this.spaces.of(userId), itemId);
    if (node.type !== FOLDER) throw new NotATopFolderError(itemId);
  }

  // one of the user's items, by its Item id; NoSuchUploadError for any other
  private async own(space: OwnSpace | null, itemId: string) {
    const node = space && (await this.tree.item(space.id, { itemId }));
    if (!space || !node) throw new NoSuchUploadError(itemId);
    return { space, node };
  }

  private async idOf(space: OwnSpace, key: string) {
    const node = await this.tree.item(space.id, { key });
    return node!.itemId;
  }
}
