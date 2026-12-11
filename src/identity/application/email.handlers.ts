import {
  CommandHandler,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import {
  AddressLimits,
  ADDRESS_WINDOW_MS,
  CODE_ATTEMPTS,
  CODE_TTL_MS,
  CodeDeadError,
  CodeHasher,
  CodeSentRecentlyError,
  CodeWrongError,
  checkFree,
  checkSending,
  EmailAlreadyAddedError,
  EmailIsPrimaryError,
  EmailNotFoundError,
  MAX_EMAILS,
  newCode,
  normalizeEmail,
  pendingCode,
  RESEND_AFTER_MS,
  TooManyEmailsError,
  triesSpent,
  UserEmail,
  UserEmailRepository,
} from '../domain/emails.js';
import { ALL_GROUP } from '../domain/groups.js';
import { Mailer } from '../domain/mailer.js';
import {
  AddEmailCommand,
  RemoveEmailCommand,
  VerifyEmailCommand,
  type EmailDto,
} from './commands.js';
import { MembershipChanges } from './group.handlers.js';
import { ListEmailsQuery } from './queries.js';

const dto = (email: UserEmail, now = new Date()): EmailDto => ({
  email: email.email,
  verifiedAt: email.verifiedAt,
  codeExpiresAt: email.attemptsLeft(now) > 0 ? email.code!.expiresAt : null,
});

// A code to the address: new, or added again for a new code. Nothing of
// the user's groups changes until it's verified, and nothing is told of
// whose the address may be (that's for when a code is entered).
@CommandHandler(AddEmailCommand)
export class AddEmailHandler implements ICommandHandler<AddEmailCommand> {
  constructor(
    private readonly emails: UserEmailRepository,
    private readonly limits: AddressLimits,
    private readonly hasher: CodeHasher,
    private readonly mailer: Mailer,
  ) {}

  async execute({ userId, email: raw }: AddEmailCommand) {
    const address = normalizeEmail(raw);
    if ((await this.emails.primaryOf(userId)) === address)
      throw new EmailIsPrimaryError(address);
    const had = await this.emails.find(userId, address);
    if (had?.verifiedAt) throw new EmailAlreadyAddedError(address);
    if (!had && (await this.emails.listOf(userId)).length >= MAX_EMAILS)
      throw new TooManyEmailsError();
    // by the address, whoever asks: a removed row forgets nothing here,
    // and of two adds at once only one gets past the minute
    checkSending(
      await this.limits.sending(address, {
        cooldownMs: RESEND_AFTER_MS,
        windowMs: ADDRESS_WINDOW_MS,
      }),
    );
    const code = newCode();
    const pending = pendingCode(this.hasher.hash(address, code));
    const email = new UserEmail(userId, address, null, pending);
    const saved = had
      ? await this.emails.reissue(userId, address, pending)
      : await this.emails.addPending(email);
    if (!saved)
      throw had
        ? new EmailAlreadyAddedError(address)
        : new CodeSentRecentlyError();
    await this.mailer.send({
      to: address,
      subject: `${code} is your UniHub code`,
      text:
        `Enter ${code} on UniHub to confirm this is your email. ` +
        `It holds for ${CODE_TTL_MS / 60_000} minutes. ` +
        "If you didn't ask for it, ignore this mail.",
    });
    return dto(email);
  }
}

// The code entered: right, the address counts for the user's groups from
// the next request on; wrong, a try is spent, of the code and of the
// user's day on the address, and the error says how many are left.
@CommandHandler(VerifyEmailCommand)
export class VerifyEmailHandler implements ICommandHandler<VerifyEmailCommand> {
  constructor(
    private readonly emails: UserEmailRepository,
    private readonly limits: AddressLimits,
    private readonly hasher: CodeHasher,
    private readonly changes: MembershipChanges,
  ) {}

  async execute({ userId, email: raw, code }: VerifyEmailCommand) {
    const address = normalizeEmail(raw);
    const email = await this.emails.find(userId, address);
    if (!email) throw new EmailNotFoundError(address);
    if (email.verifiedAt) throw new EmailAlreadyAddedError(address);
    if (triesSpent(await this.limits.failures(address, userId)))
      throw new CodeDeadError();
    const now = new Date();
    const hash = this.hasher.hash(address, code);
    const check = email.check(hash, now);
    if (check === 'dead') throw new CodeDeadError();
    if (check === 'wrong') {
      const spent = await this.emails.spendTry(
        userId,
        address,
        email.code!.hash,
        now,
      );
      if (spent === null) throw new CodeDeadError();
      // counted only once a try was spent: a dead code costs the day nothing
      const failures = await this.limits.failed(
        address,
        userId,
        ADDRESS_WINDOW_MS,
      );
      throw new CodeWrongError(
        triesSpent(failures) ? 0 : CODE_ATTEMPTS - spent,
      );
    }
    // someone else may have proven it theirs since the code was sent
    checkFree(userId, address, await this.emails.holderOf(address));
    if (!(await this.emails.markVerified(userId, address, hash, now)))
      throw new CodeDeadError();
    await this.changes.changed(ALL_GROUP, userId);
    return dto(new UserEmail(userId, address, now), now);
  }
}

@CommandHandler(RemoveEmailCommand)
export class RemoveEmailHandler implements ICommandHandler<RemoveEmailCommand> {
  constructor(
    private readonly emails: UserEmailRepository,
    private readonly changes: MembershipChanges,
  ) {}

  async execute({ userId, email }: RemoveEmailCommand) {
    const address = normalizeEmail(email);
    const removed = await this.emails.remove(userId, address);
    if (!removed) throw new EmailNotFoundError(address);
    // one still waiting for its code counted for no group
    if (removed.verifiedAt) await this.changes.changed(ALL_GROUP, userId);
  }
}

@QueryHandler(ListEmailsQuery)
export class ListEmailsHandler implements IQueryHandler<ListEmailsQuery> {
  constructor(private readonly emails: UserEmailRepository) {}

  async execute({ userId }: ListEmailsQuery) {
    const now = new Date();
    return (await this.emails.listOf(userId)).map((email) => dto(email, now));
  }
}
