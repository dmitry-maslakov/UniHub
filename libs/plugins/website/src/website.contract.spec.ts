import { Logger } from '@nestjs/common';
import { MemorySitePace } from '@app/plugin-sdk';
import { connectorContract } from '@app/plugin-sdk/testing';
import { WebsiteConnector } from './website.connector.js';
import { FakeSite, page, sitemap, SITE, TEXT } from './website.fakes.js';

// every page starts a worker thread, seconds each on a busy CI runner
vi.setConfig({ testTimeout: 30_000 });

const site = new FakeSite().listen();
beforeEach(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
const k = (path: string) => `faculty.example.edu${path}`;

// Two sections of one site, as two people's groups would have them: both
// list the shared page and the document it links, each has a page of its
// own, and A's has a document of its own
const seed = () => {
  const link = (path: string) => `<a href="${path}">file</a>`;
  site.set('/a.xml', sitemap('/p/shared', '/p/a1', '/p/a2', '/p/a3'));
  site.set('/b.xml', sitemap('/p/shared', '/p/b1'));
  for (const [path, main] of [
    ['/p/shared', `<p>${TEXT}</p>${link('/d/shared.pdf')}`],
    ['/p/a1', `<p>${TEXT} a1</p>`],
    ['/p/a2', `<p>${TEXT} a2</p>`],
    ['/p/a3', `<p>${TEXT} a3</p>${link('/d/a3.pdf')}`],
    ['/p/b1', `<p>${TEXT} b1</p>`],
  ])
    site.set(path, page(main));
  site.set('/d/shared.pdf', 'SHARED');
  site.set('/d/a3.pdf', 'A3');
};

const connection = (name: string, sitemapPath: string) => ({
  kind: 'section',
  settings: { url: SITE, name, sitemap: sitemapPath, files: true },
});

connectorContract(
  'the website connector',
  () =>
    new WebsiteConnector(
      {
        userAgent: 'course-sync',
        delayMs: 0,
        maxRequests: 900,
        maxMs: 45 * 60_000,
      },
      new MemorySitePace(),
    ),
  {
    a: connection('A', '/a.xml'),
    b: connection('B', '/b.xml'),
    onlyA: [k('/p/a1'), k('/p/a3'), k('/d/a3.pdf')],
    onlyB: [k('/p/b1')],
    reset: seed,
    break: () => {
      site.down = true;
    },
    restore: () => {
      site.down = false;
    },
    // a page of A's with its document: the others are three of four
    remove: () => {
      site.set('/a.xml', sitemap('/p/shared', '/p/a1', '/p/a2'));
      return k('/p/a3');
    },
  },
);
