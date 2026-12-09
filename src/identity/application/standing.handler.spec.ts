import { Ban } from '../domain/ban.js';
import { UnknownUserError } from '../domain/errors.js';
import { ADMIN_ROLE, Reader } from '../domain/reader.js';
import { InMemoryCourseAccess, InMemoryReaders } from './identity.fakes.js';
import { StandingQuery } from './queries.js';
import { StandingHandler } from './standing.handler.js';

async function standingOf(reader: Reader) {
  const access = new InMemoryCourseAccess();
  await access.grant('ana', 'os');
  const handler = new StandingHandler(
    new InMemoryReaders(new Map([['ana', reader]])),
    access,
  );
  return handler.execute(new StandingQuery('ana'));
}

describe('StandingQuery', () => {
  it('answers the courses granted to a reader, an admin as one', async () => {
    expect(await standingOf(new Reader([], null))).toEqual({
      kind: 'reader',
      courses: ['os'],
    });
    expect(await standingOf(new Reader([ADMIN_ROLE], null))).toEqual({
      kind: 'admin',
    });
  });

  it('answers a banned user as banned, grants or not', async () => {
    expect(await standingOf(new Reader([], new Ban(null)))).toEqual({
      kind: 'banned',
    });
  });

  it('refuses a user who does not exist', async () => {
    const handler = new StandingHandler(
      new InMemoryReaders(),
      new InMemoryCourseAccess(),
    );
    await expect(
      handler.execute(new StandingQuery('nobody')),
    ).rejects.toBeInstanceOf(UnknownUserError);
  });
});
