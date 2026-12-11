import { restSearchRequest, scopeOf, searchRequest } from './search-request.js';

// what the request adds to its values (the kernel's StoredText, catalog's
// Slug): its bounds and defaults
describe('searchRequest', () => {
  it('reads a query string, ten files by default', () => {
    expect(searchRequest.parse({ q: 'semafor' })).toEqual({
      q: 'semafor',
      limit: 10,
    });
    expect(
      searchRequest.parse({ q: 'Čačak', course: 'os', limit: '50' }),
    ).toEqual({ q: 'Čačak', course: 'os', limit: 50 });
  });

  it('refuses words too short or too long, and limits out of bounds', () => {
    for (const request of [
      {},
      { q: 'a' },
      { q: 'a'.repeat(501) },
      { q: ['semafor', 'mreža'] },
      { q: 'semafor', limit: '0' },
      { q: 'semafor', limit: '51' },
      { q: 'semafor', course: 'Not A Slug' },
    ])
      expect(searchRequest.safeParse(request).success).toBe(false);
  });
});

describe('restSearchRequest', () => {
  it('covers every course by default, `shown=true` as `scope=default`', () => {
    const scope = (query: Record<string, string>) =>
      scopeOf(restSearchRequest.parse({ q: 'semafor', ...query }));
    expect(scope({})).toBe('all');
    expect(scope({ scope: 'default' })).toBe('default');
    expect(scope({ shown: 'true' })).toBe('default');
    expect(scope({ shown: 'false', scope: 'default' })).toBe('default');
    expect(scope({ shown: 'true', scope: 'all' })).toBe('default');
    expect(
      restSearchRequest.safeParse({ q: 'semafor', scope: 'mine' }).success,
    ).toBe(false);
  });
});
