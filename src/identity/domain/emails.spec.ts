import {
  checkFree,
  CODE_ATTEMPTS,
  CODE_TTL_MS,
  CodeSentRecentlyError,
  EmailAlreadyAddedError,
  EmailIsPrimaryError,
  EmailTakenError,
  hashCode,
  newCode,
  normalizeEmail,
  RESEND_AFTER_MS,
  UserEmail,
} from './emails.js';

const now = new Date('2026-12-11T10:00:00Z');
const later = (ms: number) => new Date(now.getTime() + ms);

const issued = (code = '123456') => {
  const email = new UserEmail('bo', 'bo@ftn.uns.ac.rs');
  email.issue(code, now);
  return email;
};

describe('a school email', () => {
  it('is verified by its code, which goes with it', () => {
    const email = issued();

    expect(email.verify('123456', later(1000))).toBe('verified');
    expect(email.verifiedAt).toEqual(later(1000));
    expect(email.code).toBeNull();
  });

  it('keeps its code hashed, never as it was sent', () => {
    const email = issued();
    expect(email.code?.hash).not.toContain('123456');
    expect(email.code?.hash).toBe(hashCode('bo@ftn.uns.ac.rs', '123456'));
  });

  it('spends a try on a wrong code, and the last one kills it', () => {
    const email = issued();

    for (let i = 1; i < CODE_ATTEMPTS; i++) {
      expect(email.verify('000000', now)).toBe('wrong');
      expect(email.attemptsLeft(now)).toBe(CODE_ATTEMPTS - i);
    }
    expect(email.verify('000000', now)).toBe('wrong');
    expect(email.attemptsLeft(now)).toBe(0);
    // the right one is no use now
    expect(email.verify('123456', now)).toBe('dead');
    expect(email.verifiedAt).toBeNull();
  });

  it('takes no code past its ten minutes, nor one never sent', () => {
    expect(issued().verify('123456', later(CODE_TTL_MS))).toBe('dead');
    expect(new UserEmail('bo', 'bo@ftn.uns.ac.rs').verify('123456', now)).toBe(
      'dead',
    );
  });

  it('gets a new code once a minute at most, which replaces the last', () => {
    const email = issued();

    expect(() => email.issue('654321', later(RESEND_AFTER_MS - 1))).toThrow(
      CodeSentRecentlyError,
    );
    email.verify('000000', now);
    email.issue('654321', later(RESEND_AFTER_MS));
    expect(email.attemptsLeft(later(RESEND_AFTER_MS))).toBe(CODE_ATTEMPTS);
    expect(email.verify('123456', later(RESEND_AFTER_MS))).toBe('wrong');
    expect(email.verify('654321', later(RESEND_AFTER_MS))).toBe('verified');
  });

  it('once verified, takes no code and no new one', () => {
    const email = issued();
    email.verify('123456', now);

    expect(() => email.issue('654321', later(RESEND_AFTER_MS))).toThrow(
      EmailAlreadyAddedError,
    );
    expect(() => email.verify('123456', now)).toThrow(EmailAlreadyAddedError);
  });
});

describe('who may add an address', () => {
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
