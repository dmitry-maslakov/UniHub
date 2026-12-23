import { Readable } from 'node:stream';
import { MediaType } from '@app/kernel';
import { InMemoryBlobs } from '../../../test/in-memory-blobs.js';
import { sha256 } from '../../../test/sha256.js';
import type {
  CourseFileDto,
  CourseReads,
  Reader,
} from '../../catalog/contracts.js';
import type { ConnectionReads } from '../../connections/contracts.js';
import type { MemberReads, TextReads } from '../../processing/contracts.js';
import { readableOn } from './access.fakes.js';
import { CourseReader, MAX_WAITING, VIEW_SLOTS } from './course-reader.js';
import { NotReadableError, NotViewableError, ViewBusyError } from './errors.js';
import { PageRenderer } from './renderer.js';

// The reader's own guards; what a user may read is access.e2e's
const content = '%PDF slides of f1';
const picture = 'png bytes';
const file = (id: string, rootId: string): CourseFileDto => ({
  id,
  rootId,
  parentId: null,
  type: 'file',
  name: `${id}.pdf`,
  path: '',
  url: null,
  size: 3,
  mime: MediaType.parse('application/pdf'),
  sourceUpdatedAt: new Date('2026-11-03T09:00:00Z'),
  contentHash: sha256(content),
});
// ana reads os-2026; f2 is of a course bo reads
const files = [
  file('f1', 'os-2026'),
  file('f2', 'net-top'),
  {
    ...file('f4', 'os-2026'),
    name: 'plot.png',
    mime: MediaType.parse('image/png'),
    contentHash: sha256(picture),
  },
];

class FakeRenderer extends PageRenderer {
  async image(data: Buffer) {
    return Buffer.from(`jpeg of ${data.toString()}`);
  }
  async pdf(data: Buffer, page: number) {
    return {
      pages: 3,
      data: Buffer.from(`jpeg of ${data.toString()} p${page}`),
    };
  }
}

function reader(renderer: PageRenderer = new FakeRenderer()) {
  const reads = {
    file: async (_: Reader, itemId: string) =>
      files.find((f) => f.id === itemId && f.rootId === 'os-2026') ?? null,
  };
  const blobs = new InMemoryBlobs({ holding: [content, picture] });
  return {
    blobs,
    reader: new CourseReader(
      reads as unknown as CourseReads,
      {} as ConnectionReads,
      {} as TextReads,
      {} as MemberReads,
      readableOn({ reads }),
      blobs,
      renderer,
    ),
  };
}

describe('CourseReader', () => {
  it("answers the same for a file of someone else's course and none", async () => {
    const { reader: r } = reader();
    for (const id of ['f2', 'missing']) {
      await expect(r.file('ana', id)).rejects.toThrowError(
        new NotReadableError('file'),
      );
      await expect(r.content('ana', id)).rejects.toBeInstanceOf(
        NotReadableError,
      );
      // nor a member of an archive in a file it may not read
      await expect(r.content('ana', id, 'lab/main.c')).rejects.toThrowError(
        new NotReadableError('file'),
      );
    }
  });

  it('refuses an image or a PDF past its limit, without reading on', async () => {
    const { reader: r, blobs } = reader();
    const chunk = Buffer.alloc(1024 * 1024);
    let read = 0;
    const endless = () =>
      Readable.from(
        (function* () {
          for (;;) {
            read += 1;
            yield chunk;
          }
        })(),
      );
    vi.spyOn(blobs, 'get').mockImplementation(async () => endless());
    await expect(r.view('ana', 'f4', { page: 1 })).rejects.toThrowError(
      new NotViewableError('too large'),
    );
    expect(read).toBeLessThanOrEqual(34);
    await expect(r.view('ana', 'f1', { page: 1 })).rejects.toThrowError(
      new NotViewableError('too large'),
    );
  });

  it('draws two pictures at once, the rest wait, and a long queue is refused', async () => {
    let drawing = 0;
    let most = 0;
    const gate = Promise.withResolvers<void>();
    class Slow extends FakeRenderer {
      override async image(data: Buffer) {
        drawing += 1;
        most = Math.max(most, drawing);
        await gate.promise;
        drawing -= 1;
        return super.image(data);
      }
    }
    const { reader: r } = reader(new Slow());
    const asked = Array.from({ length: VIEW_SLOTS + MAX_WAITING }, () =>
      r.view('ana', 'f4', { page: 1 }),
    );
    await vi.waitFor(() => expect(drawing).toBe(VIEW_SLOTS));
    await expect(r.view('ana', 'f4', { page: 1 })).rejects.toBeInstanceOf(
      ViewBusyError,
    );
    gate.resolve();
    await Promise.all(asked);
    expect(most).toBe(VIEW_SLOTS);
  });
});
