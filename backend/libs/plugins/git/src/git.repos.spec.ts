import { Errors } from 'isomorphic-git';
import {
  RateLimitedError,
  SourceDownError,
  SourceNotFoundError,
} from '@app/plugin-sdk';
import { forgeErrorOf } from './git.repos.js';

const repo = { host: 'github.com', path: 'ftn/os-labs' };
const http = (status: number) => new Errors.HttpError(status, '', '');

describe('forgeErrorOf', () => {
  it("says a repository a forge won't show is not there: forges answer 401 for one that isn't public", () => {
    for (const status of [401, 403, 404])
      expect(forgeErrorOf(http(status), repo)).toBeInstanceOf(
        SourceNotFoundError,
      );
  });

  it('says a limit, and any other answer the forge away', () => {
    expect(forgeErrorOf(http(429), repo)).toBeInstanceOf(RateLimitedError);
    expect(forgeErrorOf(http(502), repo)).toBeInstanceOf(SourceDownError);
  });

  it("leaves what isn't the forge's answer as it is", () => {
    const error = new Error('a bug');
    expect(forgeErrorOf(error, repo)).toBe(error);
  });
});
