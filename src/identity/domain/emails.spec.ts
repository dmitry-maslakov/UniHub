import {
  checkFree,
  checkSending,
  CODE_ATTEMPTS,
  CODE_TTL_MS,
  CODES_PER_ADDRESS,
  CodeSentRecentlyError,
  EmailAlreadyAddedError,
  EmailIsPrimaryError,
  EmailTakenError,
  FAILED_TRIES_PER_ADDRESS,
  newCode,
  normalizeEmail,
  pendingCode,
  TooManyCodesError,
  triesSpent,
  UserEmail,
} from './emails.js';

const now = new Date('2026-12-11T10:00:00Z');
const later = (ms: number) => new Date(now.getTime() + ms);

const waiting = (attempts = 0) =>
  new UserEmail('bo', 'bo@ftn.uns.ac.rs', null, {
    ...pendingCode('right', now),
    attempts,
  });

describe('a code entered', () => {
  it('matches the one waiting by its hash, or is wrong', () => {
    expect(waiting().check('right', later(1000))).toBe('match');
    expect(waiting().check('other', later(1000))).toBe('wrong');
  });

  it('is too late past ten minutes, its tries spent, or with none sent', () => {
    expect(waiting().check('right', later(CODE_TTL_MS))).toBe('dead');
    expect(waiting(CODE_ATTEMPTS).check('right', now)).toBe('dead');
    expect(new UserEmail('bo', 'bo@ftn.uns.ac.rs').check('right', now)).toBe(
      'dead',
    );
  });

  it('counts the tries left, none for a verified address', () => {
    expect(waiting().attemptsLeft(now)).toBe(CODE_ATTEMPTS);
    expect(waiting(CODE_ATTEMPTS - 1).attemptsLeft(now)).toBe(1);
    expect(new UserEmail('bo', 'bo@ftn.uns.ac.rs', now).attemptsLeft(now)).toBe(
      0,
    );
  });
});

describe('what an address takes, whoever adds it', () => {
  it('a code once a minute', () => {
    expect(() => checkSending({ recent: true, sent: 1 })).toThrow(
      CodeSentRecentlyError,
    );
  });

  it(`${CODES_PER_ADDRESS} codes a day`, () => {
    expect(() =>
      checkSending({ recent: false, sent: CODES_PER_ADDRESS }),
    ).not.toThrow();
    expect(() =>
      checkSending({ recent: false, sent: CODES_PER_ADDRESS + 1 }),
    ).toThrow(TooManyCodesError);
  });

  it(`${FAILED_TRIES_PER_ADDRESS} wrong tries a day`, () => {
    expect(triesSpent(FAILED_TRIES_PER_ADDRESS - 1)).toBe(false);
    expect(triesSpent(FAILED_TRIES_PER_ADDRESS)).toBe(true);
  });
});

describe('who may verify an address', () => {
  it('anyone, when nobody has it (a code waiting is no hold)', () => {
    expect(() => checkFree('bo', 'x@ftn.uns.ac.rs', null)).not.toThrow();
  });

  it("nobody, when it's another's, primary or verified", () => {
    for (const primary of [true, false])
      expect(() =>
        checkFree('bo', 'x@ftn.uns.ac.rs', { userId: 'ana', primary }),
      ).toThrow(EmailTakenError);
  });

  it('not the user whose own primary or verified email it is', () => {
    expect(() =>
      checkFree('bo', 'bo@gmail.com', { userId: 'bo', primary: true }),
    ).toThrow(EmailIsPrimaryError);
    expect(() =>
      checkFree('bo', 'bo@ftn.uns.ac.rs', { userId: 'bo', primary: false }),
    ).toThrow(EmailAlreadyAddedError);
  });
});

describe('codes and addresses', () => {
  it('are six digits', () => {
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(/^\d{6}$/);
  });

  it('are compared in lower case, without spaces around', () => {
    expect(normalizeEmail(' Bo@FTN.uns.ac.rs ')).toBe('bo@ftn.uns.ac.rs');
  });
});
