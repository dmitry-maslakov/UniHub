import { describe, expect, it } from 'vitest';
import { sha256Hex } from './sha256';

describe('sha256Hex', () => {
  it('hashes an empty file', async () => {
    expect(await sha256Hex(new Blob([]))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('hashes a file of several chunks as one, telling how far it read', async () => {
    const bytes = new Uint8Array(9 * 1024 * 1024).map((_, i) => i % 251);
    const read: number[] = [];
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    expect(await sha256Hex(new Blob([bytes]), (n) => read.push(n))).toBe(
      Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''),
    );
    expect(read).toEqual([4 * 1024 * 1024, 8 * 1024 * 1024, bytes.length]);
  });
});
