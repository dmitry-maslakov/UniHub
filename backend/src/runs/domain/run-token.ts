import { createHash, randomBytes } from 'node:crypto';

// A run's token (connectors-v3.md, §2): `rt_` and 32 random bytes, handed
// to the connector once with its run, and kept by its sha256 alone. It
// writes only to its run's connection, while the run goes.

const PREFIX = 'rt_';
const TOKEN = /^rt_[A-Za-z0-9_-]{43}$/;

export function newRunToken() {
  const token = PREFIX + randomBytes(32).toString('base64url');
  return { token, hash: hashOfToken(token) };
}

export const hashOfToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

// whether it's shaped as a run's token at all, before it's looked up
export const isRunToken = (value: string) => TOKEN.test(value);
