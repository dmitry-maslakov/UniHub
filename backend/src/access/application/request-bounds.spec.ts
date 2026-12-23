import { downloadRequestSchema } from './downloads.js';
import { opensInline } from './inline.js';
import { memberSchema, pageSchema, textPageSchema } from './page.js';
import { searchRequest } from './search-request.js';
import { viewKind } from './viewable.js';

// The bounds of what a public route takes: sizes, NUL bytes, postgres' int4
const id = '6f0d9b3e-3c2a-4f6e-8a55-0c1f4e6a9b11';
const items = (n: number) => Array(n).fill({ file: id });

describe('request bounds', () => {
  it.each([
    ['download', downloadRequestSchema, { items: items(500) }],
    ['member', memberSchema, { member: 'lab/main.c' }],
    ['page', pageSchema, { offset: '20', limit: '200' }],
    ['text page', textPageSchema, { page: '3', processor: 'zz-ocr' }],
    ['search', searchRequest, { q: 'semafor', limit: '50' }],
  ] as const)('%s takes what is within them', (_, schema, ok) => {
    expect(schema.safeParse(ok).success).toBe(true);
  });

  it.each([
    ['download', downloadRequestSchema, { items: [] }],
    ['download', downloadRequestSchema, { items: items(501) }],
    [
      'download',
      downloadRequestSchema,
      { items: [{ file: id, member: 'a'.repeat(1025) }] },
    ],
    ['member', memberSchema, { member: 'a'.repeat(1025) }],
    ['member', memberSchema, { member: 'a\u0000.c' }],
    ['member', memberSchema, { member: ['a.c', 'b.c'] }],
    ['page', pageSchema, { limit: '201' }],
    ['page', pageSchema, { offset: '99999999999999999999' }],
    ['page', pageSchema, { offset: ['1', '2'] }],
    ['text page', textPageSchema, { page: '2147483648' }],
    ['text page', textPageSchema, { processor: ['a', 'b'] }],
    ['search', searchRequest, { q: 'a'.repeat(501) }],
    ['search', searchRequest, { q: 'semafor', limit: '51' }],
  ] as const)('%s refuses %j', (_, schema, bad) => {
    expect(schema.safeParse(bad).success).toBe(false);
  });

  it("composes a member's letters, as the hub keeps them", () => {
    expect(memberSchema.parse({ member: 'Vežbe/čas.c' })).toEqual({
      member: 'Vežbe/čas.c',
    });
  });
});

// pages that run and pictures that can hold scripts never open on the hub's
// origin, nor reach the image viewer
describe('inline and view', () => {
  it.each(['text/html', 'image/svg+xml', 'application/xhtml+xml'])(
    'never opens %s inline',
    (mime) => expect(opensInline(mime)).toBe(false),
  );

  it('never views an SVG as an image', () => {
    expect(viewKind('image/svg+xml', 'logo.png')).toBeNull();
    expect(viewKind(null, 'logo.svg')).toBeNull();
    expect(viewKind('image/png', 'x')).toBe('image');
  });
});
