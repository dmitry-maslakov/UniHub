import { contentIdOf, stableHash } from './content-id.js';

describe('contentIdOf', () => {
  it('is the address and the version', () => {
    expect(contentIdOf({ url: 'canvas.ftn/file:123', version: 't1' })).toBe(
      'canvas.ftn/file:123@t1',
    );
  });

  it('reads one etag the same whichever way the server writes it', () => {
    expect(contentIdOf({ url: 'a', etag: 'W/"abc"' })).toBe(
      contentIdOf({ url: 'a', etag: '"abc"' }),
    );
  });

  it('reads a date and its text alike', () => {
    expect(
      contentIdOf({ url: 'a', lastModified: new Date('2026-01-02T03:04:05Z') }),
    ).toBe(contentIdOf({ url: 'a', lastModified: '2026-01-02T03:04:05Z' }));
  });
});

describe('stableHash', () => {
  it('does not depend on the order of keys', () => {
    expect(stableHash({ a: 1, b: { c: 2, d: 3 } })).toBe(
      stableHash({ b: { d: 3, c: 2 }, a: 1 }),
    );
  });
});
