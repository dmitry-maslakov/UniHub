import { bearerOf } from './auth.interceptor.js';

describe('bearerOf', () => {
  it('is the text of a Bearer header and nothing else', () => {
    expect(bearerOf('Bearer rt_abc')).toBe('rt_abc');
    expect(bearerOf('bearer ck_abc')).toBe('ck_abc');
    expect(bearerOf('Basic abc')).toBeUndefined();
    expect(bearerOf('Bearer')).toBeUndefined();
    expect(bearerOf('Bearer a b')).toBeUndefined();
    expect(bearerOf(null)).toBeUndefined();
    expect(bearerOf(undefined)).toBeUndefined();
  });
});
