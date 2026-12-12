import { Ban } from '../domain/ban.js';
import { UnknownUserError } from '../domain/errors.js';
import { ADMIN_ROLE, Reader } from '../domain/reader.js';
import { InMemoryReaders } from './identity.fakes.js';
import { StandingQuery } from './queries.js';
import { StandingHandler } from './standing.handler.js';

const standingOf = (reader?: Reader) =>
  new StandingHandler(
    new InMemoryReaders(new Map(reader ? [['ana', reader]] : [])),
  ).execute(new StandingQuery('ana'));

describe('StandingQuery', () => {
  it("answers a user's standing", async () => {
    expect(await standingOf(new Reader([], null))).toEqual({ kind: 'reader' });
    expect(await standingOf(new Reader([ADMIN_ROLE], null))).toEqual({
      kind: 'admin',
    });
    expect(await standingOf(new Reader([], new Ban(null)))).toEqual({
      kind: 'banned',
    });
  });

  it('refuses a user who does not exist', async () => {
    await expect(standingOf()).rejects.toBeInstanceOf(UnknownUserError);
  });
});
