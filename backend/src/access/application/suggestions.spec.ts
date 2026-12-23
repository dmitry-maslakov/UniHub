import type { ContentHash } from '@app/kernel';
import { MIN_SHARED, suggestedHost } from './suggestions.js';

const in_ = (candidateRootId: string, ...hashes: string[]) =>
  hashes.map((hash) => ({ candidateRootId, hash: hash as ContentHash }));
// the candidates' top items, by the course each is in: a1 and a2 are both
// in a
const candidates = new Map([
  ['a1', { slug: 'a', name: 'A' }],
  ['a2', { slug: 'a', name: 'A' }],
  ['b', { slug: 'b', name: 'B' }],
  ['c', { slug: 'c', name: 'C' }],
]);

describe('suggestedHost', () => {
  it(`suggests the course that shares the most contents, at least ${MIN_SHARED}`, () => {
    expect(
      suggestedHost(
        [...in_('a1', 'h1', 'h2'), ...in_('b', 'h1', 'h2', 'h3')],
        candidates,
      ),
    ).toEqual({ slug: 'b', name: 'B', shared: 3 });
    // one alone isn't enough
    expect(suggestedHost(in_('c', 'h4'), candidates)).toBeNull();
    expect(suggestedHost([], candidates)).toBeNull();
  });

  it('counts a content once, however many top items of a course hold it', () => {
    expect(
      suggestedHost(
        [...in_('a1', 'h1'), ...in_('a2', 'h1', 'h2'), ...in_('b', 'h1')],
        candidates,
      ),
    ).toEqual({ slug: 'a', name: 'A', shared: 2 });
    expect(
      suggestedHost([...in_('a1', 'h1'), ...in_('a2', 'h1')], candidates),
    ).toBeNull();
  });

  it('gives a tie to the first course by slug', () => {
    expect(
      suggestedHost(
        [...in_('c', 'h1', 'h2'), ...in_('b', 'h1', 'h2')],
        candidates,
      ),
    ).toMatchObject({ slug: 'b' });
  });

  it('counts no top item that is no candidate', () => {
    expect(suggestedHost(in_('elsewhere', 'h1', 'h2'), candidates)).toBeNull();
  });
});
