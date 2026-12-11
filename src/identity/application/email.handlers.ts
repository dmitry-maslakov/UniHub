import {
  CommandHandler,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import {
  checkFree,
  CODE_TTL_MS,
  CodeDeadError,
  CodeWrongError,
  EmailNotFoundError,
  MAX_EMAILS,
  newCode,
  normalizeEmail,
  TooManyEmailsError,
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
  codeExpiresAt:
    email.code && email.attemptsLeft(now) > 0 ? email.code.expiresAt : null,
});

// A code to the address: new, or added again for a new code. Nothing of
// the user's groups changes until it's verified.
@CommandHandler(AddEmailCommand)
export class AddEmailHandler implements ICommandHandler<AddEmailCommand> {
  constructor(
    private readonly emails: UserEmailRepository,
    private readonly mailer: Mailer,
  ) {}

  async execute({ userId, email: raw }: AddEmailCommand) {
    const address = normalizeEmail(raw);
    checkFree(userId, address, await this.emails.holderOf(address));
    let email = await this.emails.find(userId, address);
    if (!email) {
      if ((await this.emails.listOf(userId)).length >= MAX_EMAILS)
        throw new TooManyEmailsError();
      email = new UserEmail(userId, address);
    }
    const code = newCode();
    email.issue(code);
    await this.emails.save(email);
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
// the next request on; wrong, a try is spent, and the error says how many
// are left.
@CommandHandler(VerifyEmailCommand)
export class VerifyEmailHandler implements ICommandHandler<VerifyEmailCommand> {
  constructor(
    private readonly emails: UserEmailRepository,
    private readonly changes: MembershipChanges,
  ) {}

  async execute({ userId, email: raw, code }: VerifyEmailCommand) {
    const address = normalizeEmail(raw);
    const email = await this.emails.find(userId, address);
    if (!email) throw new EmailNotFoundError(address);
    const outcome = email.verify(code);
    if (outcome === 'dead') throw new CodeDeadError();
    // someone else may have proven it theirs since the code was sent
    if (outcome === 'verified')
      checkFree(userId, address, await this.emails.holderOf(address));
    await this.emails.save(email);
    if (outcome === 'wrong') throw new CodeWrongError(email.attemptsLeft());
    await this.changes.changed(ALL_GROUP, userId);
    return dto(email);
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
