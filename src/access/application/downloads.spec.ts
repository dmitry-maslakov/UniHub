import { Readable } from 'node:stream';
import type { CourseReader } from './course-reader.js';
import { Downloads, MAX_BYTES } from './downloads.js';
import { DownloadTooLargeError, NotReadableError } from './errors.js';
import {
  DownloadRequests,
  type DownloadRequest,
} from '../domain/download-requests.js';

class FakeRequests extends DownloadRequests {
  readonly kept = new Map<string, DownloadRequest>();
  async put(request: DownloadRequest) {
    const id = `r${this.kept.size + 1}`;
    this.kept.set(id, request);
    return id;
  }
  async get(id: string) {
    return this.kept.get(id) ?? null;
  }
}

// ana reads a1 and a2 of the course `os`, and archive z, with the member
// src/main.c; b1 is of `net`; nope is nobody's. A file's course is the id of
// its top item; os is made of two
const catalog = (): Record<
  string,
  { name: string; path: string; size: number; course: string }
> => ({
  a1: { name: 'a.pdf', path: 'Labs', size: 10, course: 'os-2026' },
  a2: { name: 'a.pdf', path: 'Labs', size: 20, course: 'os-2026' },
  b1: { name: 'b.pdf', path: '', size: 5, course: 'net-top' },
  z: { name: 'lab1.zip', path: 'Labs', size: 100, course: 'os-2026' },
  big: { name: 'big.iso', path: '', size: MAX_BYTES, course: 'os-2026' },
  // of the other top item of os
  guest: { name: 'g.txt', path: '', size: 1, course: 'os-wiki' },
});

function downloads() {
  const files = catalog();
  const reads: string[] = [];
  const asked: string[] = [];
  const reading = {
    entry: async (fileId: string, member?: string) => {
      const file = files[fileId];
      if (!file || (member !== undefined && member !== 'src/main.c'))
        throw new NotReadableError(file ? 'member' : 'file');
      return member === undefined
        ? { ...file, archive: undefined }
        : { ...file, name: 'main.c', size: 9, archive: file.name };
    },
    content: async (fileId: string, member?: string) => {
      reads.push(`${fileId}${member ? `:${member}` : ''}`);
      return { stream: Readable.from(['bytes']) };
    },
  };
  const os = { slug: 'os', name: 'Operativni sistemi' };
  const reader = {
    readingFiles: async (userId: string) => {
      asked.push(userId);
      return reading;
    },
    courseNames: async () =>
      new Map([
        ['os-2026', os],
        ['os-wiki', os],
        ['net-top', { slug: 'net', name: 'Mreže' }],
      ]),
  } as unknown as CourseReader;
  const requests = new FakeRequests();
  return {
    downloads: new Downloads(reader, requests),
    requests,
    reads,
    asked,
    files,
  };
}

describe('Downloads', () => {
  it('refuses over a gibibyte in all, and keeps nothing', async () => {
    const { downloads: d, requests } = downloads();

    expect(await d.request('ana', [{ file: 'big' }])).toMatchObject({
      size: MAX_BYTES,
    });
    await expect(
      d.request('ana', [{ file: 'big' }, { file: 'b1' }]),
    ).rejects.toThrowError(new DownloadTooLargeError(MAX_BYTES));
    expect(requests.kept.size).toBe(1);
  });

  it("refuses the whole request when one item isn't hers, and keeps nothing", async () => {
    const { downloads: d, requests } = downloads();

    await expect(
      d.request('ana', [{ file: 'a1' }, { file: 'nope' }]),
    ).rejects.toThrowError(new NotReadableError('file'));
    await expect(
      d.request('ana', [{ file: 'z', member: 'src/gone.c' }]),
    ).rejects.toThrowError(new NotReadableError('member'));
    expect(requests.kept.size).toBe(0);
  });

  it("opens none of another user's, an unknown or an expired id", async () => {
    const { downloads: d, requests } = downloads();
    await d.request('ana', [{ file: 'a1' }]);

    for (const [user, id] of [
      ['bob', 'r1'],
      ['ana', 'r2'],
    ] as const)
      await expect(d.open(user, id)).rejects.toThrowError(
        new NotReadableError('download'),
      );
    // run out
    requests.kept.clear();
    await expect(d.open('ana', 'r1')).rejects.toThrowError(
      new NotReadableError('download'),
    );
  });

  it('checks them again as it opens them', async () => {
    const { downloads: d, files } = downloads();
    await d.request('ana', [{ file: 'a1' }]);
    delete files.a1;

    await expect(d.open('ana', 'r1')).rejects.toThrowError(
      new NotReadableError('file'),
    );
  });
});
