import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { ConflictError, InvalidError, NotFoundError } from '@app/kernel';

// A school email: an address a user proves theirs besides the one they
// signed in with, by a code sent to it, so its domain counts for the groups
// that take members by email (groups.ts) as their primary's does. It never
// becomes the address they sign in with, which Better Auth keeps.

// how long a code holds, how many tries it takes, and how soon another
// may be sent to the same address
export const CODE_TTL_MS = 10 * 60 * 1000;
export const CODE_ATTEMPTS = 5;
export const RESEND_AFTER_MS = 60 * 1000;
// addresses per user, waiting for their code or verified: each one waiting
// is mail the hub sends to someone
export const MAX_EMAILS = 5;

// Better Auth keeps emails in lower case: so are these, to compare with them
export const normalizeEmail = (raw: string) => raw.trim().toLowerCase();

// six digits, from a secure source
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

// Kept hashed with its address, so the table read gives no code away. Six
// digits are few to try offline; what keeps them is five tries and ten
// minutes.
export const hashCode = (email: string, code: string) =>
  createHash('sha256').update(`${email}\n${code.trim()}`).digest('hex');

const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// the code that waits to be entered: its hash, until when, tries spent
export interface PendingCode {
  hash: string;
  sentAt: Date;
  expiresAt: Date;
  attempts: number;
}

export type VerifyOutcome = 'verified' | 'wrong' | 'dead';

export class UserEmail {
  constructor(
    readonly userId: string,
    readonly email: string,
    private _verifiedAt: Date | null = null,
    private _code: PendingCode | null = null,
  ) {}

  get verifiedAt() {
    return this._verifiedAt;
  }

  get code() {
    return this._code;
  }

  // A new code, for the address added or added again: a new one replaces
  // the last, once a minute at most. An address verified takes none.
  issue(code: string, now = new Date()) {
    if (this._verifiedAt) throw new EmailAlreadyAddedError(this.email);
    if (
      this._code &&
      now.getTime() - this._code.sentAt.getTime() < RESEND_AFTER_MS
    )
      throw new CodeSentRecentlyError(
        new Date(this._code.sentAt.getTime() + RESEND_AFTER_MS),
      );
    this._code = {
      hash: hashCode(this.email, code),
      sentAt: now,
      expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      attempts: 0,
    };
  }

  // A try of the code: right, the address is verified and the code goes;
  // wrong, a try is spent, and the last one kills the code. One expired,
  // spent or never sent is dead: only a new one verifies it. What it
  // changed is for the caller to save, whatever the outcome.
  verify(code: string, now = new Date()): VerifyOutcome {
    if (this._verifiedAt) throw new EmailAlreadyAddedError(this.email);
    const pending = this._code;
    if (
      !pending ||
      pending.expiresAt <= now ||
      pending.attempts >= CODE_ATTEMPTS
    )
      return 'dead';
    if (sameHash(pending.hash, hashCode(this.email, code))) {
      this._verifiedAt = now;
      this._code = null;
      return 'verified';
    }
    this._code = { ...pending, attempts: pending.attempts + 1 };
    return 'wrong';
  }

  // tries left of the code now, 0 when it's dead
  attemptsLeft(now = new Date()) {
    const pending = this._code;
    if (!pending || pending.expiresAt <= now) return 0;
    return Math.max(0, CODE_ATTEMPTS - pending.attempts);
  }
}

// who has an address already: as the one they sign in with, or as a
// school email they verified
export interface EmailHolder {
  userId: string;
  primary: boolean;
}

// An address is the one user's who proved it: not someone else's primary
// or verified school email, nor the user's own primary, which counts
// already. Waiting for a code is no hold: whoever enters theirs first has it.
export function checkFree(
  userId: string,
  email: string,
  holder: EmailHolder | null,
) {
  if (!holder) return;
  if (holder.userId !== userId) throw new EmailTakenError(email);
  if (holder.primary) throw new EmailIsPrimaryError(email);
  throw new EmailAlreadyAddedError(email);
}

export abstract class UserEmailRepository {
  // the user's, waiting and verified, oldest first
  abstract listOf(userId: string): Promise<UserEmail[]>;
  abstract find(userId: string, email: string): Promise<UserEmail | null>;
  // EmailTakenError when another user verified the address meanwhile
  abstract save(email: UserEmail): Promise<void>;
  // the one removed, null when the user had none such
  abstract remove(userId: string, email: string): Promise<UserEmail | null>;
  abstract holderOf(email: string): Promise<EmailHolder | null>;
}

export class EmailTakenError extends ConflictError {
  readonly reason = 'EMAIL_TAKEN';

  constructor(readonly email: string) {
    super('another account has this email');
  }
}

export class EmailIsPrimaryError extends ConflictError {
  readonly reason = 'EMAIL_IS_PRIMARY';

  constructor(readonly email: string) {
    super('this is the email you sign in with: it counts already');
  }
}

export class EmailAlreadyAddedError extends ConflictError {
  readonly reason = 'EMAIL_ALREADY_ADDED';

  constructor(readonly email: string) {
    super('this email is verified already');
  }
}

export class TooManyEmailsError extends ConflictError {
  readonly reason = 'TOO_MANY_EMAILS';

  constructor() {
    super(`at most ${MAX_EMAILS} emails: remove one first`);
  }
}

export class CodeSentRecentlyError extends ConflictError {
  readonly reason = 'CODE_SENT_RECENTLY';

  constructor(readonly retryAt: Date) {
    super('a code was sent less than a minute ago: wait for it');
  }
}

export class CodeWrongError extends InvalidError {
  readonly reason = 'CODE_WRONG';

  constructor(readonly attemptsLeft: number) {
    super(
      attemptsLeft > 0
        ? `wrong code: ${attemptsLeft} tries left`
        : 'wrong code: ask for a new one',
    );
  }
}

export class CodeDeadError extends InvalidError {
  readonly reason = 'CODE_EXPIRED';

  constructor() {
    super('the code expired or took too many tries: ask for a new one');
  }
}

export class EmailNotFoundError extends NotFoundError {
  readonly reason = 'EMAIL_NOT_FOUND';

  constructor(readonly email: string) {
    super('no such email of yours: add it first');
  }
}
