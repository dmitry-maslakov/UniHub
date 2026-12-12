import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import iconv from 'iconv-lite';
import sharp from 'sharp';
import { PluginName } from '@app/kernel';
import { PlainTextModule } from '@app/plugins/plain-text';
import type { Mail } from '../src/identity/domain/mailer.js';
import { PrismaService } from '../src/platform/database/prisma.service.js';
import {
  GetPageTextsQuery,
  GetTextPageQuery,
  ListMembersQuery,
  ListTextsQuery,
} from '../src/processing/contracts.js';
import { UnpackingRepository } from '../src/processing/domain/unpacking.js';
import { accounts } from './accounts.js';
import { bootApp } from './app.js';
import { processorsOn } from './fake-plugins.js';
import { sha256 } from './sha256.js';
import { sources, sourceOf } from './sources.js';

// What a file holds, read back: the processing module's texts as the
// database answers them (the newest version of each processor on, a
// version with no parts left out, the longest text first), plain-text as
// the hub runs it on bytes a run stores, and a file as a picture through
// the route and the tool, on the real renderer behind a content read's
// access. What a processor makes of a file, what is viewable and how big it
// is drawn, are their unit specs'.

const notes = '# Uvod\n\nČitati pažljivo.\n\n# Zadatak\n\nŠta se dešava?\n';
// written on Windows, in its code page
const notesBytes = iconv.encode(notes, 'win1250');
const lecture = readFileSync(
  new URL(
    '../libs/plugins/office-text/src/fixtures/lecture.pdf',
    import.meta.url,
  ),
);

describe('texts', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signUp, userId, agent } = accounts(() => app, mails);
  let queries: QueryBus;
  const hash = sha256('texts: a scanned lecture');
  const split = sha256('texts: a document split differently');
  const picture = sha256('texts: a picture');
  const blank = sha256('texts: a blank picture');
  const processor = (name: string) => PluginName.parse(name);
  let reader: string;
  let stranger: string;
  let auth: Record<string, string>;
  const ids: Record<string, string> = {};

  const view = (path: string, cookie = reader) =>
    http()
      .get(`/api/files/${path}`)
      .set('cookie', cookie)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const tool = (args: object) =>
    http()
      .post('/api/mcp')
      .set('accept', 'application/json, text/event-stream')
      .set(auth)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'view_file', arguments: args },
      })
      .expect(200)
      .then(
        (res) =>
          res.body.result as {
            isError?: boolean;
            content: { type: string; text?: string; data?: string }[];
          },
      );

  beforeAll(async () => {
    app = await bootApp({
      mails,
      imports: [
        PlainTextModule,
        processorsOn('office-text', 'ocr', 'zz-empty'),
      ],
    });
    // the hub fetches its own keys over loopback to check a token
    await app.listen(0);
    queries = app.get(QueryBus);
    const prisma = app.get(PrismaService);
    const representation = (
      content: string,
      name: string,
      version: number,
      parts: string[],
    ) =>
      prisma.representation.create({
        data: { hash: content, processor: name, version, parts },
      });
    // office-text: its newest version is the shorter one, and the one that
    // counts; ocr: the longest text; zz-empty: its newest version found
    // nothing, so its older one is not a text either; aa-off is off
    await representation(hash, 'office-text', 1, ['an old, longer first page']);
    await representation(hash, 'office-text', 2, ['slide', 'second slide']);
    await representation(hash, 'ocr', 1, [
      '',
      'text read off the second slide',
    ]);
    await representation(hash, 'zz-empty', 1, ['old text']);
    await representation(hash, 'zz-empty', 2, []);
    await representation(hash, 'aa-off', 1, [
      'text of a processor that is off',
    ]);
    // one document, split into 3 by one processor and into 2 by another
    await representation(split, 'office-text', 1, [
      'the main text of the whole document',
      'b',
    ]);
    await representation(split, 'ocr', 1, ['', 'longer second', '']);
    // a picture in an archive, one read and one that held no text
    await representation(picture, 'ocr', 1, ['Računarske mreže']);
    await representation(blank, 'ocr', 1, []);
    await app.get(UnpackingRepository).save({
      hash: sha256('texts: an archive'),
      unpacker: processor('archives'),
      version: 1,
      policy: 1,
      members: [
        { path: 'a.png', hash: picture, size: 1, mime: null, leftOut: null },
        { path: 'b.png', hash: blank, size: 1, mime: null, leftOut: null },
      ],
      cutShort: null,
    });

    const plain = await sourceOf(app, {
      connector: 'plain-text-test',
      owner: { type: 'group', id: 'all' },
    });
    await plain.send([
      { key: 'notes', type: 'file', title: 'notes.md', contentId: 'notes@1' },
    ]);
    await plain.upload('notes@1', notesBytes);

    const src = sources(app, 'view-test');
    const wide = await sharp({
      create: {
        width: 3200,
        height: 800,
        channels: 3,
        background: { r: 20, g: 80, b: 160 },
      },
    })
      .png()
      .toBuffer();
    reader = await signUp('reader@view.test');
    stranger = await signUp('stranger@view.test');
    // the reader's own connection reads the course
    const own = await src.connection({
      type: 'user',
      id: await userId('reader@view.test'),
    });
    const files = [
      ['plot', 'plot.png', 'image/png', wide],
      ['lecture', 'lecture.pdf', 'application/pdf', lecture],
      ['notes', 'notes.txt', 'text/plain', Buffer.from('just words')],
    ] as const;
    await src.run(
      own,
      [
        { key: 'c1', type: 'course', title: 'Physics 2026' },
        ...files.map(([key, title, mime]) => ({
          key,
          parent: 'c1',
          type: 'file',
          title,
          mime,
          contentId: `${key}@1`,
        })),
      ],
      Object.fromEntries(
        files.map(([key, , , content]) => [`${key}@1`, content]),
      ),
    );
    for (const [key] of files) ids[key] = await src.itemId(key);
    auth = await agent('reader@view.test');
  });

  afterAll(() => app.close());

  it("lists each processor's newest text, the largest first, none that has no parts", async () => {
    expect(await queries.execute(new ListTextsQuery(hash))).toEqual([
      { processor: 'ocr', version: 1, pages: 2 },
      { processor: 'office-text', version: 2, pages: 2 },
    ]);
  });

  it("reads a page's longest text when no processor is named", async () => {
    expect(await queries.execute(new GetTextPageQuery(hash, 2))).toEqual({
      processor: 'ocr',
      version: 1,
      pages: 2,
      page: 2,
      text: 'text read off the second slide',
    });
    // ocr found nothing on page 1
    expect(await queries.execute(new GetTextPageQuery(hash, 1))).toMatchObject({
      processor: 'office-text',
      text: 'slide',
    });
  });

  it('reads the page of the processor named, as it did', async () => {
    expect(
      await queries.execute(
        new GetTextPageQuery(hash, 2, processor('office-text')),
      ),
    ).toMatchObject({
      processor: 'office-text',
      version: 2,
      text: 'second slide',
    });
    for (const [page, name] of [
      [3, 'office-text'],
      [0, 'office-text'],
      [1.5, 'office-text'],
      [1, 'aa-off'],
      [1, 'zz-empty'],
    ] as const)
      expect(
        await queries.execute(
          new GetTextPageQuery(hash, page, processor(name)),
        ),
      ).toBeNull();
    expect(await queries.execute(new GetTextPageQuery(hash, 3))).toBeNull();
  });

  it('answers from the largest text when they are split differently', async () => {
    // ocr has more pages and a longer page 2, but it isn't the main text
    expect(await queries.execute(new GetTextPageQuery(split, 2))).toMatchObject(
      { processor: 'office-text', pages: 2, text: 'b' },
    );
    expect(await queries.execute(new GetTextPageQuery(split, 3))).toBeNull();
    // named, each has its own
    expect(
      await queries.execute(new GetTextPageQuery(split, 2, processor('ocr'))),
    ).toMatchObject({ text: 'longer second' });
    // every row that has the page is still every row
    expect(
      (await queries.execute(new GetPageTextsQuery(split, 2))).map(
        (t) => t.processor,
      ),
    ).toEqual(['ocr', 'office-text']);
  });

  it('reads every text of a page, the longest first', async () => {
    expect(await queries.execute(new GetPageTextsQuery(hash, 2))).toEqual([
      expect.objectContaining({ processor: 'ocr', text: expect.any(String) }),
      expect.objectContaining({
        processor: 'office-text',
        text: 'second slide',
      }),
    ]);
    // a page whose text is empty is a row, last
    expect(
      (await queries.execute(new GetPageTextsQuery(hash, 1))).map((t) => [
        t.processor,
        t.text,
      ]),
    ).toEqual([
      ['office-text', 'slide'],
      ['ocr', ''],
    ]);
    expect(await queries.execute(new GetPageTextsQuery(hash, 3))).toEqual([]);
    expect(await queries.execute(new GetPageTextsQuery(hash, 0))).toEqual([]);
  });

  it("lists a member's texts only if it has parts", async () => {
    const members = await queries.execute(
      new ListMembersQuery(sha256('texts: an archive'), 0, 10),
    );

    expect(members.map(({ path, texts }) => [path, texts])).toEqual([
      ['a.png', [{ processor: 'ocr', version: 1, pages: 1 }]],
      ['b.png', []],
    ]);
  });

  it('turns a text file into pages a reader gets', async () => {
    await vi.waitFor(
      async () =>
        expect(
          await queries.execute(new ListTextsQuery(sha256(notesBytes))),
        ).toEqual([{ processor: 'plain-text', version: 1, pages: 2 }]),
      { timeout: 20_000, interval: 200 },
    );

    expect(
      await queries.execute(new GetTextPageQuery(sha256(notesBytes), 2)),
    ).toMatchObject({ text: '# Zadatak\n\nŠta se dešava?\n' });
  });

  const jpegOf = async (data: Buffer) => {
    expect([...data.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    return sharp(data).metadata();
  };

  it('answers an image as a JPEG that fits', async () => {
    const res = await view(`${ids.plot}/view`).expect(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['content-disposition']).toMatch(/^inline/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(res.headers['x-page-count']).toBeUndefined();
    expect(res.headers['x-ratelimit-limit-views']).toBe('60');
    const { width, height } = await jpegOf(res.body);
    expect(width).toBe(1568);
    expect(height).toBe(392);
  });

  it('answers a page of a PDF, and how many it has', async () => {
    const res = await view(`${ids.lecture}/view?page=1`).expect(200);
    const pages = Number(res.headers['x-page-count']);
    expect(pages).toBeGreaterThan(0);
    const { width, height } = await jpegOf(res.body);
    expect(Math.max(width!, height!)).toBeLessThanOrEqual(1568);
    await view(`${ids.lecture}/view?page=${pages + 1}`).expect(404);
  });

  it('turns away, uncached, a user who does not read the file and a file that is no picture', async () => {
    const gone = await view(`${ids.plot}/view`, stranger).expect(404);
    expect(gone.headers['cache-control']).toBeUndefined();
    const text = await view(`${ids.notes}/view`).expect(422);
    expect(JSON.parse(text.body.toString())).toMatchObject({
      code: 'NOT_VIEWABLE',
    });
    expect(text.headers['cache-control']).toBeUndefined();
    await view(`${ids.lecture}/view?page=0`).expect(400);
  });

  it('counts the tool and the route against one limit', async () => {
    const left = async () =>
      Number(
        (await view(`${ids.plot}/view`).expect(200)).headers[
          'x-ratelimit-remaining-views'
        ],
      );
    const before = await left();
    await tool({ file: ids.plot });
    expect(await left()).toBe(before - 2);
  });

  it('gives an agent the picture and a line saying what it is', async () => {
    const image = await tool({ file: ids.plot });
    const [picture, caption] = image.content;
    expect(picture!.type).toBe('image');
    expect((await jpegOf(Buffer.from(picture!.data!, 'base64'))).width).toBe(
      1568,
    );
    expect(caption!.text).toBe('plot.png');

    const page = await tool({ file: ids.lecture, page: 1 });
    expect(page.content[0]!.type).toBe('image');
    expect(page.content[1]!.text).toMatch(/^lecture\.pdf, page 1 of \d+$/);

    const none = await tool({ file: ids.notes });
    expect(none.isError).toBe(true);
    expect(none.content[0]!.text).toContain('not viewable');
  });
});
