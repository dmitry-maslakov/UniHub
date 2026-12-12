import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import type { Mail } from '../src/identity/domain/mailer.js';
import { bootApp } from './app.js';
import { accounts } from './accounts.js';
import { sources } from './sources.js';

// A file as a picture, once through each way in: the route and the tool.
// What is viewable and how big it is drawn are checked in unit specs; here
// the wiring is: the real renderer behind the access a content read has.

const SPACE = 'view-test';
const lecture = readFileSync(
  new URL(
    '../libs/plugins/office-text/src/fixtures/lecture.pdf',
    import.meta.url,
  ),
);

describe('File view', { timeout: 30_000 }, () => {
  let app: INestApplication;
  const mails: Mail[] = [];
  const { http, signUp, userId, agent } = accounts(() => app, mails);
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
    app = await bootApp({ mails });
    // the hub fetches its own keys over loopback to check a token
    await app.listen(0);
    const src = sources(app, SPACE);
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

  it('turns away a user who does not read the file, and a file that is no picture', async () => {
    await view(`${ids.plot}/view`, stranger).expect(404);
    const text = await view(`${ids.notes}/view`).expect(422);
    expect(JSON.parse(text.body.toString())).toMatchObject({
      code: 'NOT_VIEWABLE',
    });
    await view(`${ids.lecture}/view?page=0`).expect(400);
  });

  it('caches only what it answers, never an error', async () => {
    const found = await view(`${ids.plot}/view`).expect(200);
    expect(found.headers['cache-control']).toBe('private, max-age=3600');
    const gone = await view(`${ids.plot}/view`, stranger).expect(404);
    expect(gone.headers['cache-control']).toBeUndefined();
    const refused = await view(`${ids.notes}/view`).expect(422);
    expect(refused.headers['cache-control']).toBeUndefined();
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
