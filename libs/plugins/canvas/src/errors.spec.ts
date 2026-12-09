import { verdictOf } from '@app/plugin-sdk';
import {
  CanvasError,
  DownloadFailedError,
  NoAnswerError,
  NotVisibleError,
  TokenRejectedError,
} from './errors.js';

const URL = 'https://canvas.example.edu/api/v1/x';

// what run.scope() tells the hub of what Canvas said
describe("Canvas's errors, as the contract's words", () => {
  it('say a refused or missing thing is closed or gone, and a refused token auth', () => {
    expect(verdictOf(new NotVisibleError(404, URL))).toMatchObject({
      kind: 'not_found',
    });
    for (const status of [401, 403])
      expect(verdictOf(new NotVisibleError(status, URL))).toMatchObject({
        kind: 'forbidden',
      });
    expect(verdictOf(new TokenRejectedError(401, URL))).toMatchObject({
      kind: 'auth',
    });
  });

  it('say a throttled token is rate limited, and any other failure the source down', () => {
    expect(verdictOf(new CanvasError(429, URL))).toMatchObject({
      kind: 'rate_limited',
    });
    expect(verdictOf(new CanvasError(403, URL, true))).toMatchObject({
      kind: 'rate_limited',
    });
    for (const error of [
      new CanvasError(503, URL),
      new CanvasError(400, URL),
      new NoAnswerError(URL, 'timeout'),
      new DownloadFailedError(URL, 'aborted'),
    ])
      expect(verdictOf(error)).toMatchObject({ kind: 'down' });
  });
});
