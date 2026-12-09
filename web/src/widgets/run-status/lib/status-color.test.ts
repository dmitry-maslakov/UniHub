import { describe, expect, it } from 'vitest';
import { failKey, statusColor } from './status-color';

describe('statusColor', () => {
  it('tells going, done, partial and failed apart', () => {
    expect(statusColor('running')).toBe('blue');
    expect(statusColor('succeeded')).toBe('green');
    expect(statusColor('partial')).toBe('yellow');
    expect(statusColor('failed')).toBe('red');
  });
});

describe('failKey', () => {
  it('names what the source said, and falls back for the rest', () => {
    expect(failKey('auth')).toBe('failed.auth');
    expect(failKey('rate_limited')).toBe('failed.rate_limited');
    expect(failKey(null)).toBe('failed.other');
    expect(failKey('new_one' as never)).toBe('failed.other');
  });
});
