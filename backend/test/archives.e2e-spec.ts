import { readFileSync } from 'node:fs';
import { buffer } from 'node:stream/consumers';
import { gzipSync } from 'node:zlib';
import type { INestApplication } from '@nestjs/common';
import tar from 'tar-stream';
import yazl from 'yazl';
import type { Client } from '@opensearch-project/opensearch';
import { ArchivesModule } from '@app/plugins/archives';
import { OfficeTextModule } from '@app/plugins/office-text';
import { PlainTextModule } from '@app/plugins/plain-text';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import { OPENSEARCH } from '../src/platform/search/opensearch.module.js';
import { ReconcileIndex } from '../src/processing/application/reconcile-index.js';
import { recordsIndexName } from '../src/processing/infrastructure/search/text-index.mapping.js';
import { bootApp } from './app.js';
import { testEnv } from './env.js';
import { sha256 } from './sha256.js';
import { sourceOf, type Source } from './sources.js';

// archives as the hub runs it, on bytes a connector's run stores: found
// among the plugins, the members of a zip a link holds stored and each read
// by the processor that takes its name (office-text the pdf), a tgz in it
// opened in the same walk, the tree's paths indexed while a link holds the
// archive. What it makes of an archive is checked in its unit specs, the
// walk's rules in processing's, who finds which member on fakes
// (CourseSearch).

const connector = 'archives-test';
const lecture = readFileSync(
  new URL(
    '../libs/plugins/office-text/src/fixtures/lecture.pdf',
    import.meta.url,
  ),
);
const semafor = 'int semafor = 1;\n';
const inner = 'int inner = 2;\n';
const WAIT = { timeout: 45_000, interval: 500 };

async function zipOf(files: Record<string, string | Buffer>) {
  const zip = new yazl.ZipFile();
  for (const [name, content] of Object.entries(files))
    zip.addBuffer(Buffer.from(content), name);
  zip.end();
  return buffer(zip.outputStream);
}

async function tgzOf(files: Record<string, string>) {
  const pack = tar.pack();
  for (const [name, content] of Object.entries(files))
    pack.entry({ name }, content);
  pack.finalize();
  return gzipSync(await buffer(pack));
}

describe('archives', { timeout: 60_000 }, () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let source: Source;
  let zip: Buffer;
  // what a processor made of a member's content
  const text = async (content: string | Buffer, processor: string) => {
    const stored = await prisma.representation.findFirst({
      where: { hash: sha256(content), processor },
    });
    return (stored?.parts as string[] | undefined)?.join('\n');
  };
  // the ids of a record's documents in the index
  const record = async (kind: string, id: string) => {
    const { body } = await app.get<Client>(OPENSEARCH).search({
      index: recordsIndexName(testEnv.OPENSEARCH_INDEX_PREFIX),
      body: {
        size: 100,
        query: {
          bool: { filter: [{ term: { kind } }, { term: { record: id } }] },
        },
        _source: ['member'],
      },
    });
    return body.hits.hits.map(
      ({ _source }) => (_source as { member?: string } | undefined)?.member,
    );
  };

  beforeAll(async () => {
    app = await bootApp({
      imports: [ArchivesModule, PlainTextModule, OfficeTextModule],
    });
    prisma = app.get(PrismaService);
    zip = await zipOf({
      'lab/semafor.c': semafor,
      'lab/plot.py': 'print("histogram")\n',
      'README.md': '# Vežbe\n',
      'docs/lecture.pdf': lecture,
      'lab/old.tgz': await tgzOf({ 'inner.c': inner }),
    });
    source = await sourceOf(app, {
      connector,
      owner: { type: 'group', id: 'all' },
    });
    await source.send([
      { key: 'c1', type: 'course', title: 'Arhitektura' },
      {
        key: 'labs',
        parent: 'c1',
        type: 'file',
        title: 'labs.zip',
        contentId: 'labs@1',
      },
    ]);
    await source.upload('labs@1', zip);
  });

  afterAll(() => app.close());

  it("stores an archive's members, then the texts the processors make of them", async () => {
    await vi.waitFor(async () => {
      expect(await text(semafor, 'plain-text')).toContain('semafor');
      expect(await text('print("histogram")\n', 'plain-text')).toContain(
        'histogram',
      );
      expect(await text('# Vežbe\n', 'plain-text')).toContain('Vežbe');
      expect(await text(lecture, 'office-text')).toBeTruthy();
      expect(await text(inner, 'plain-text')).toContain('inner');
    }, WAIT);

    const members = await prisma.member.findMany({
      where: { hash: sha256(zip) },
      orderBy: { position: 'asc' },
    });
    expect(members.map(({ path }) => path)).toEqual([
      'lab/semafor.c',
      'lab/plot.py',
      'README.md',
      'docs/lecture.pdf',
      'lab/old.tgz',
      'lab/old.tgz/inner.c',
    ]);
  });

  // the tree is worth finding only while a link holds the archive
  it("indexes the archive's tree while a link holds it, and takes it out in the reconcile once none does", async () => {
    await vi.waitFor(
      async () =>
        expect(await record('tree', sha256(zip))).toEqual(
          expect.arrayContaining(['lab/semafor.c', 'lab/old.tgz/inner.c']),
        ),
      WAIT,
    );

    await prisma.link.deleteMany({
      where: { connectionId: source.connectionId, item: { key: 'labs' } },
    });
    await app.get(ReconcileIndex).run();

    // behind whatever else the reconcile queued of what the specs before left
    // (the files share the index), a text's job a refresh (about 1 s) each
    await vi.waitFor(
      async () => {
        expect(await record('tree', sha256(zip))).toEqual([]);
        expect(await record('title', sha256(zip))).toEqual([]);
      },
      { ...WAIT, timeout: 120_000 },
    );
  }, 180_000);
});
