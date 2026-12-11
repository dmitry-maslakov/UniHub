import { randomInt, timingSafeEqual } from 'node:crypto';
import { ConflictError, InvalidError, NotFoundError } from '@app/kernel';

// A school email: an address a user proves theirs besides the one they
// signed in with, by a code sent to it, so its domain counts for the groups
// that take members by email (groups.ts) as their primary's does. It never
// becomes the address they sign in with, which Better Auth keeps.

// a code: how long it holds and how many tries it takes
export const CODE_TTL_MS = 10 * 60 * 1000;
export const CODE_ATTEMPTS = 5;
// addresses per user, waiting for their code or verified: each one waiting
// is mail the hub sends to someone
export const MAX_EMAILS = 5;

// What an address takes, however often it's removed and added again
// (AddressLimits keeps them apart from the rows): a code once a minute and
// five a day, whoever asks for them; and ten wrong tries a day by one user,
// past which no code of it is taken from that user till the day is out.
// Wrong tries are counted per user, so nobody can lock an address's owner
// out by guessing; codes asked for are counted per address, so nobody can
// have it mailed without end, at the cost that someone asking for its codes
// can delay its owner by up to a day.
export const RESEND_AFTER_MS = 60 * 1000;
export const ADDRESS_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CODES_PER_ADDRESS = 5;
export const FAILED_TRIES_PER_ADDRESS = 10;

// Better Auth keeps emails in lower case: so are these, to compare with them
export const normalizeEmail = (raw: string) => raw.trim().toLowerCase();

// six digits, from a secure source
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

// A code as it's kept: hashed with its address under a key of the hub's
// (an HMAC), so the table read gives none away and can't be tried offline.
export abstract class CodeHasher {
  abstract hash(email: string, code: string): string;
}

const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// the code that waits to be entered: its hash, until when, tries spent
export interface PendingCode {
  hash: string;
  sentAt: Date;
  expiresAt: Date;
  attempts: number;
}

export const pendingCode = (hash: string, now = new Date()): PendingCode => ({
  hash,
  sentAt: now,
  expiresAt: new Date(now.getTime() + CODE_TTL_MS),
  attempts: 0,
});

// what a code entered is to the one waiting: it, another, or too late (it
// expired, its tries are spent, or none was sent)
export type CodeCheck = 'match' | 'wrong' | 'dead';

export class UserEmail {
  constructor(
    readonly userId: string,
    readonly email: string,
    readonly verifiedAt: Date | null = null,
    readonly code: PendingCode | null = null,
  ) {}

  // The code entered, by its hash, against the one waiting. What it leads
  // to is the repository's to make so, on the condition it was decided on
  // (markVerified, spendTry): two tries at once can't both spend the same
  // one, nor a wrong one undo a right one.
  check(hash: string, now = new Date()): CodeCheck {
    if (this.attemptsLeft(now) === 0) return 'dead';
    return sameHash(this.code!.hash, hash) ? 'match' : 'wrong';
  }

  // tries left of the code now, 0 when it's dead or there's none
  attemptsLeft(now = new Date()) {
    const pending = this.code;
    if (this.verifiedAt || !pending || pending.expiresAt <= now) return 0;
    return Math.max(0, CODE_ATTEMPTS - pending.attempts);
  }
}

// who has an address already: as the verified one they sign in with, or as
// a school email they verified
export interface EmailHolder {
  userId: string;
  primary: boolean;
}

// An address is the one user's who proved it: not someone else's verified
// primary or school email, nor the user's own primary, which counts
// already. Asked when a code is entered, never when one is asked for: an
// add tells nobody whose an address is. Waiting for a code is no hold:
// whoever enters theirs first has it.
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

// what an address has had of codes sent, with the one being sent counted
// unless one went within the minute
export interface Sending {
  recent: boolean;
  sent: number;
}

export function checkSending({ recent, sent }: Sending) {
  if (recent) throw new CodeSentRecentlyError();
  if (sent > CODES_PER_ADDRESS) throw new TooManyCodesError();
}

// past the day's wrong tries of a user, an address takes no code of theirs
export const triesSpent = (failures: number) =>
  failures >= FAILED_TRIES_PER_ADDRESS;

// An address's counts, apart from its rows (Redis): what a removed row
// would otherwise forget
export abstract class AddressLimits {
  // a code to send, whoever asks: none counted when one went within
  // `cooldownMs`; the window starts with its first code
  abstract sending(
    address: string,
    limits: { cooldownMs: number; windowMs: number },
  ): Promise<Sending>;
  // a wrong try of the user's, counted; theirs of the day so far
  abstract failed(
    address: string,
    userId: string,
    windowMs: number,
  ): Promise<number>;
  abstract failures(address: string, userId: string): Promise<number>;
}

export abstract class UserEmailRepository {
  // the user's, waiting and verified, oldest first
  abstract listOf(userId: string): Promise<UserEmail[]>;
  abstract find(userId: string, email: string): Promise<UserEmail | null>;
  // the address the user signs in with
  abstract primaryOf(userId: string): Promise<string | null>;
  // a new one waiting for its code; false when the user has it already
  abstract addPending(email: UserEmail): Promise<boolean>;
  // a new code for one still waiting; false when it's verified or gone
  abstract reissue(
    userId: string,
    email: string,
    code: PendingCode,
  ): Promise<boolean>;
  // A wrong try, spent only off the code it was checked against (`codeHash`,
  // the one waiting then) while still alive, as one step in the database:
  // the tries spent now, null when it was dead (expired, spent, replaced by
  // a new code or verified meanwhile). A try on an old code never spends
  // one of the new.
  abstract spendTry(
    userId: string,
    email: string,
    codeHash: string,
    now: Date,
  ): Promise<number | null>;
  // Verified, only if the code waiting is still this one and alive, as one
  // step in the database; false otherwise. EmailTakenError when another
  // user verified the address meanwhile.
  abstract markVerified(
    userId: string,
    email: string,
    hash: string,
    now: Date,
  ): Promise<boolean>;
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

  constructor() {
    super('a code was sent to this address less than a minute ago');
  }
}

export class TooManyCodesError extends ConflictError {
  readonly reason = 'TOO_MANY_CODES';

  constructor() {
    super(`at most ${CODES_PER_ADDRESS} codes a day to one address`);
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

  get details() {
    return { attemptsLeft: this.attemptsLeft };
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
