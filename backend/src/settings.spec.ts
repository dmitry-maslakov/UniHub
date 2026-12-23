import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import type { ZodType } from 'zod';
import { canvasSettings } from '@app/plugins/canvas/canvas.config.js';
import { ocrSettings } from '@app/plugins/ocr/ocr.config.js';
import { listOf, parseSection } from '@app/plugins/website/website.config.js';
import { connectionsSettings } from './connections/connections.config.js';
import { identitySettings } from './identity/identity.config.js';
import { mailSettings } from './identity/mail.config.js';
import { metricsSettings } from './platform/metrics/metrics.config.js';

// The settings' rules that keep production safe; the defaults and ranges are
// the schemas' own, and a bad value stops the boot by name.
const secret = { BETTER_AUTH_SECRET: 'x'.repeat(32) };
const prod = { ...secret, NODE_ENV: 'production' };
const KEY_1 = randomBytes(32).toString('base64');
const KEY_2 = randomBytes(32).toString('base64');
const section = {
  url: 'https://faculty.example.edu',
  name: 'Courses',
  sitemap: '/sitemap.xml',
};

const cases: [string, ZodType, Record<string, unknown>, boolean][] = [
  // the public address in production is https
  ['production without its address', identitySettings, prod, false],
  [
    'production with its https address',
    identitySettings,
    { ...prod, BETTER_AUTH_URL: 'https://hub.uni.test' },
    true,
  ],
  ['production without mail', mailSettings, { NODE_ENV: 'production' }, false],
  // trusted origins are exact
  ...['*', 'https://*', 'https://*.uni.test', 'app.uni.test'].map(
    (TRUSTED_ORIGINS): [string, ZodType, Record<string, unknown>, boolean] => [
      `trusted origin ${TRUSTED_ORIGINS}`,
      identitySettings,
      { ...secret, TRUSTED_ORIGINS },
      false,
    ],
  ),
  [
    'trusted origins listed exactly',
    identitySettings,
    {
      ...secret,
      TRUSTED_ORIGINS: 'https://app.uni.test, http://localhost:5173',
    },
    true,
  ],
  // the secrets vault's keys are versioned 32-byte ones, each version once
  ...[KEY_1, `0:${KEY_1}`, `1:${KEY_1},1:${KEY_2}`, '1:short'].map(
    (
      CONNECTION_SECRETS,
    ): [string, ZodType, Record<string, unknown>, boolean] => [
      `vault keys ${CONNECTION_SECRETS.slice(0, 8)}`,
      connectionsSettings,
      { CONNECTION_SECRETS },
      false,
    ],
  ),
  // metrics never on the app's port, which faces the internet
  [
    'metrics on the default app port',
    metricsSettings,
    { METRICS_PORT: '3000' },
    false,
  ],
  [
    'metrics on the app port set',
    metricsSettings,
    { METRICS_PORT: '8080', PORT: '8080' },
    false,
  ],
  [
    'metrics apart from the app',
    metricsSettings,
    { METRICS_PORT: '3000', PORT: '8080' },
    true,
  ],
  // a Canvas site is https on its own port
  ...['http://canvas.example.edu', 'https://canvas.example.edu:8443'].map(
    (CANVAS_SITES): [string, ZodType, Record<string, unknown>, boolean] => [
      `canvas site ${CANVAS_SITES}`,
      canvasSettings,
      { CANVAS_SITES },
      false,
    ],
  ),
  // OCR languages go to Tesseract's command line
  ...['eng;rm', '../eng', 'eng ara', 'a=b=c'].map(
    (OCR_LANGUAGES): [string, ZodType, Record<string, unknown>, boolean] => [
      `ocr languages ${OCR_LANGUAGES}`,
      ocrSettings,
      { OCR_LANGUAGES },
      false,
    ],
  ),
];

describe('settings', () => {
  it.each(cases)('%s', (_, schema, env, ok) => {
    expect(schema.safeParse(env).success).toBe(ok);
  });

  it('list the vault keys newest first, never showing one', () => {
    const { data } = connectionsSettings.safeParse({
      CONNECTION_SECRETS: `1:${KEY_1}, 2:${KEY_2}`,
    });
    expect(data!.keys.map((k) => k.version)).toEqual([2, 1]);
    expect(inspect(data)).not.toContain(KEY_1);
  });
});

describe("a website section's settings", () => {
  it.each([
    { url: 'http://faculty.example.edu' },
    { url: 'https://faculty.example.edu:8443' },
    { url: 'https://user@faculty.example.edu' },
    { url: 'https://10.0.0.1' },
    { sitemap: '//elsewhere.example.org/sitemap.xml' },
    { sitemap: '/\\elsewhere.example.org/sitemap.xml' },
    { include: '(' },
    { content: 'div[' },
    { colour: 'red' },
  ])('refuse %o', (bad) => {
    expect(parseSection({ ...section, ...bad }).success).toBe(false);
  });

  it('take the site as its origin', () => {
    expect(
      parseSection({ ...section, url: 'Faculty.example.edu/news' }).data?.url,
    ).toBe('https://faculty.example.edu');
  });

  it('tell sections of one sitemap apart by what they include and exclude', () => {
    const all = [
      listOf({ sitemap: '/s.xml' }),
      listOf({ sitemap: '/s.xml', include: '^/a' }),
      listOf({ sitemap: '/s.xml', include: '^/b' }),
      listOf({ sitemap: '/s.xml', exclude: '^/a' }),
    ];
    expect(new Set(all).size).toBe(all.length);
  });
});
