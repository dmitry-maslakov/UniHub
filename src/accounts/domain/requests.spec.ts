import {
  REQUESTS_PER_PORTAL,
  TooManyRequestsError,
  checkRoom,
  type Request,
} from './requests.js';

const request = (n: number): Request => ({
  externalId: `https://git.example.org/r${n}`,
  name: `r${n}`,
  url: `https://git.example.org/r${n}`,
  createdAt: new Date(0),
});

describe('checkRoom', () => {
  const full = Array.from({ length: REQUESTS_PER_PORTAL }, (_, n) =>
    request(n),
  );

  it('takes one more till the account has as many as one may ask for', () => {
    expect(() =>
      checkRoom(full.slice(1), request(99).externalId),
    ).not.toThrow();
    expect(() => checkRoom(full, request(99).externalId)).toThrow(
      TooManyRequestsError,
    );
  });

  it('takes one asked for again, as no new one', () => {
    expect(() => checkRoom(full, request(3).externalId)).not.toThrow();
  });
});
