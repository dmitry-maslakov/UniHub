import { hashOfToken, isRunToken, newRunToken } from './run-token.js';

describe('a run token', () => {
  it('is rt_ and 32 random bytes, kept by its sha256', () => {
    const { token, hash } = newRunToken();
    expect(isRunToken(token)).toBe(true);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashOfToken(token)).toBe(hash);
    expect(newRunToken().token).not.toBe(token);
  });

  it('is told from anything else before it is looked up', () => {
    for (const bad of [
      '',
      'rt_short',
      'ck_' + 'a'.repeat(43),
      'rt_' + '!'.repeat(43),
    ])
      expect(isRunToken(bad), bad).toBe(false);
  });
});
