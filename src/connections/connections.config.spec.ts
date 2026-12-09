import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { connectionsSettings } from './connections.config.js';

const KEY_1 = randomBytes(32).toString('base64');
const KEY_2 = randomBytes(32).toString('base64');
const parse = (CONNECTION_SECRETS?: string) =>
  connectionsSettings.safeParse({ CONNECTION_SECRETS });

describe('CONNECTION_SECRETS', () => {
  it('lists no key when unset', () => {
    expect(parse().data?.keys).toEqual([]);
  });

  it('lists its keys newest first, never showing one', () => {
    const { data } = parse(`1:${KEY_1}, 2:${KEY_2}`);
    expect(data!.keys.map((k) => k.version)).toEqual([2, 1]);
    expect(inspect(data)).not.toContain(KEY_1);
  });

  it('refuses a key it would misread', () => {
    for (const bad of [
      KEY_1,
      `0:${KEY_1}`,
      `1:${KEY_1},1:${KEY_2}`,
      '1:short',
      `x:${KEY_1}`,
    ])
      expect(parse(bad).success, bad).toBe(false);
  });
});
