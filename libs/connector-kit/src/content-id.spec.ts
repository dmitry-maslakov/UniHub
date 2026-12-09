import { contentIdOf, stableHash } from './content-id.js';

describe('contentIdOf', () => {
  it('is the address and the version', () => {
    expect(contentIdOf({ url: 'canvas.ftn/file:123', version: 't1' })).toBe(
      'canvas.ftn/file:123@t1',
    );
  });

  it('prefers a version to an etag to a last-modified', () => {
    const base = { url: 'a/b', lastModified: '2026-01-02T03:04:05Z' };
    expect(contentIdOf({ ...base, etag: '"x"', version: 'v' })).toBe('a/b@v');
    expect(contentIdOf({ ...base, etag: '"x"' })).toBe('a/b@x');
    expect(contentIdOf(base)).toBe('a/b@2026-01-02T03:04:05.000Z');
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

  it('adds the size, and drops the fragment of the address', () => {
    expect(contentIdOf({ url: 'a/b#top', version: 'v', size: 10 })).toBe(
      'a/b@v:10',
    );
  });

  it('refuses a size alone, a bad date and no address', () => {
    expect(() => contentIdOf({ url: 'a', size: 10 })).toThrow(/no version/);
    expect(() => contentIdOf({ url: 'a', lastModified: 'soon' })).toThrow(
      /not a date/,
    );
    expect(() => contentIdOf({ url: '#x', version: 'v' })).toThrow(/address/);
  });
});

describe('stableHash', () => {
  it('does not depend on the order of keys', () => {
    expect(stableHash({ a: 1, b: { c: 2, d: 3 } })).toBe(
      stableHash({ b: { d: 3, c: 2 }, a: 1 }),
    );
  });

  it('tells records apart', () => {
    expect(stableHash({ a: 1 })).not.toBe(stableHash({ a: 2 }));
  });
});
