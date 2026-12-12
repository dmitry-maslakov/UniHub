import { Logger } from '@nestjs/common';
import { MemorySitePace } from '@app/plugin-sdk';
import { connectorContract } from '@app/plugin-sdk/testing';
import { pmwikiSettings } from './pmwiki.config.js';
import { PmwikiConnector } from './pmwiki.connector.js';
import {
  ALGEBRA,
  ANA,
  DEPT,
  FakeSite,
  farm,
  fileKey,
  keyOf,
  setChanges,
  STATISTICS,
  type Stamps,
} from './pmwiki.fakes.js';

// every page starts a worker thread, seconds each on a busy CI runner
vi.setConfig({ testTimeout: 60_000 });

const site = new FakeSite().listen();
let stamps: Stamps;

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

// The sdk's contract suite and its two-people kit on the made-up farm: two
// wikis of it, each its own connection
connectorContract(
  'the pmwiki connector',
  () =>
    new PmwikiConnector(
      pmwikiSettings.parse({ PMWIKI_DELAY_MS: '0' }),
      new MemorySitePace(),
    ),
  {
    a: { kind: 'wiki', settings: { url: ANA } },
    b: { kind: 'wiki', settings: { url: DEPT } },
    onlyA: [keyOf(ALGEBRA)],
    onlyB: [keyOf(STATISTICS)],
    reset: () => {
      stamps = farm(site);
    },
    break: () => {
      site.down = true;
    },
    restore: () => {
      site.down = false;
    },
    // a file of Algebra's page is no longer linked, and its page changed
    remove: () => {
      stamps[ALGEBRA] = '2026-11-26 09:00 UTC+1';
      setChanges(site, stamps);
      site.set(
        ALGEBRA,
        `<!DOCTYPE html><html><head><title>Ana Anić | Page</title></head><body>
<div id='wikihead'></div>
<div id='wikitext'><p>FIRST TEST.</p>
<a href='/ana/uploads/Algebra/tasks.pdf'>Tasks</a>
<a href='/ana/uploads/Algebra/results.htm'>Results</a></div>
<div id='wikifoot'><a href='${ALGEBRA}?action=edit'>Edit</a> <a href='${ALGEBRA}?action=diff'>History</a> <a href='${ALGEBRA}?action=print'>Print</a></div>
</body></html>`,
      );
      return fileKey(ALGEBRA, '/books/theory.pdf');
    },
  },
);
