import type { TokenCheck } from '../domain/access-tokens.js';
import { Ban } from '../domain/ban.js';
import { Reader } from '../domain/reader.js';
import { AuthenticateAgent } from './authenticate-agent.js';
import { FakeAccessTokens, InMemoryReaders } from './identity.fakes.js';

const hour = 60 * 60 * 1000;

function authenticate(reader: Reader | null, authorization?: string) {
  const readers = new InMemoryReaders();
  if (reader) readers.byId.set('ana', reader);
  const tokens = new FakeAccessTokens(
    new Map<string, TokenCheck>([
      ['Bearer a.b.c', { userId: 'ana' }],
      ['Bearer short.of.scope', 'insufficient-scope'],
    ]),
  );
  return new AuthenticateAgent(tokens, readers).run({
    authorization,
    dpop: undefined,
    method: 'POST',
    url: 'https://hub.example/api/mcp',
  });
}

describe('AuthenticateAgent', () => {
  const ana = new Reader([], null);

  it("names the user of a token that verifies, and nobody's otherwise", async () => {
    expect(await authenticate(ana, 'Bearer a.b.c')).toEqual({ userId: 'ana' });
    expect(await authenticate(ana, 'Bearer x.y.z')).toBeNull();
    expect(await authenticate(ana)).toBeNull();
    expect(await authenticate(ana, 'Bearer short.of.scope')).toBe(
      'insufficient-scope',
    );
  });

  it("refuses a banned user's token until the ban is over, and a deleted user's", async () => {
    const banned = (until: Date | null) =>
      authenticate(new Reader([], new Ban(until)), 'Bearer a.b.c');
    expect(await banned(null)).toBeNull();
    expect(await banned(new Date(Date.now() + hour))).toBeNull();
    expect(await banned(new Date(Date.now() - hour))).not.toBeNull();
    expect(await authenticate(null, 'Bearer a.b.c')).toBeNull();
  });
});
