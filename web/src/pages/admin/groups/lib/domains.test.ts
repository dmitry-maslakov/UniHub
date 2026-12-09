import { describe, expect, it } from 'vitest';
import { formatDomains, parseDomains } from './domains';

describe('parseDomains', () => {
  it('splits at commas, spaces and lines, drops @, lowers and keeps each once', () => {
    expect(parseDomains('@FTN.uns.ac.rs, uns.ac.rs\nftn.uns.ac.rs;  ')).toEqual(
      ['ftn.uns.ac.rs', 'uns.ac.rs'],
    );
  });

  it('is empty for nothing', () => {
    expect(parseDomains('  ')).toEqual([]);
  });

  it('formats the list the way it is typed', () => {
    expect(formatDomains(['a.edu', 'b.edu'])).toBe('a.edu, b.edu');
  });
});
