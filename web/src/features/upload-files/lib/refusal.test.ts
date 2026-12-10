import { describe, expect, it } from 'vitest';
import { refusalCode } from './refusal';

describe('refusalCode', () => {
  it("reads the hub's reason, and nothing out of what isn't one", () => {
    expect(
      refusalCode('{"statusCode":400,"message":"over","code":"QUOTA"}'),
    ).toBe('QUOTA');
    expect(refusalCode('Not found\n')).toBeUndefined();
    expect(refusalCode('null')).toBeUndefined();
    expect(refusalCode('')).toBeUndefined();
    expect(refusalCode(undefined)).toBeUndefined();
  });
});
