import type { INestApplication } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import iconv from 'iconv-lite';
import { PlainTextModule } from '@app/plugins/plain-text';
import {
  GetTextPageQuery,
  ListTextsQuery,
} from '../src/processing/contracts.js';
import { bootApp } from './app.js';
import { sha256 } from './sha256.js';
import { sourceOf } from './sources.js';

// plain-text as the hub runs it, on bytes a connector's run stores: found
// among the plugins, a thread of its own, its parts stored and read back
// page by page. What it makes of a file is checked in its unit specs.

const notes = '# Uvod\n\nČitati pažljivo.\n\n# Zadatak\n\nŠta se dešava?\n';
// written on Windows, in its code page
const bytes = iconv.encode(notes, 'win1250');

describe('plain-text', { timeout: 30_000 }, () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await bootApp({ imports: [PlainTextModule] });
    const source = await sourceOf(app, {
      connector: 'plain-text-test',
      owner: { type: 'group', id: 'all' },
    });
    await source.send([
      { key: 'notes', type: 'file', title: 'notes.md', contentId: 'notes@1' },
    ]);
    await source.upload('notes@1', bytes);
  });

  afterAll(() => app.close());

  it('turns a text file into pages a reader gets', async () => {
    const queries = app.get(QueryBus);
    await vi.waitFor(
      async () =>
        expect(
          await queries.execute(new ListTextsQuery(sha256(bytes))),
        ).toEqual([{ processor: 'plain-text', version: 1, pages: 2 }]),
      { timeout: 20_000, interval: 200 },
    );

    expect(
      await queries.execute(new GetTextPageQuery(sha256(bytes), 2)),
    ).toMatchObject({ text: '# Zadatak\n\nŠta se dešava?\n' });
  });
});
