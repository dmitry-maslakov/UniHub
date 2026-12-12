import { describe, expect, it } from 'vitest';
import { formatters } from './use-format';

describe('formatters', () => {
  it('says sizes as a file manager does, in each language', () => {
    expect(formatters('en').size(512)).toBe('512 B');
    expect(formatters('en').size(1_400_000)).toBe('1.4 MB');
    expect(formatters('sr-Latn').size(1_400_000)).toBe('1,4 MB');
    expect(formatters('en').size(2_500_000_000)).toBe('2.5 GB');
    expect(formatters('en').size(999_960)).toBe('1.0 MB');
    expect(formatters('en').count(2000)).toBe('2,000');
    expect(formatters('sr-Latn').count(2000)).toBe('2.000');
  });
});
