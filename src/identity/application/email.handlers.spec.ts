import { EventBus } from '@nestjs/cqrs';
import {
  CODE_ATTEMPTS,
  CODES_PER_ADDRESS,
  CodeDeadError,
  CodeSentRecentlyError,
  CodeWrongError,
  EmailAlreadyAddedError,
  EmailIsPrimaryError,
  EmailNotFoundError,
  EmailTakenError,
  FAILED_TRIES_PER_ADDRESS,
  MAX_EMAILS,
  RESEND_AFTER_MS,
  TooManyCodesError,
  TooManyEmailsError,
} from '../domain/emails.js';
import { GroupMembershipChangedEvent } from '../domain/events.js';
import { ALL_GROUP, Group, type Person } from '../domain/groups.js';
import {
  AddEmailCommand,
  RemoveEmailCommand,
  VerifyEmailCommand,
} from './commands.js';
import {
  AddEmailHandler,
  ListEmailsHandler,
  RemoveEmailHandler,
  VerifyEmailHandler,
} from './email.handlers.js';
import { GroupsOfUserHandler, MembershipChanges } from './group.handlers.js';
import {
  FakeMailer,
  InMemoryAddressLimits,
  InMemoryGroupEpoch,
  InMemoryGroups,
  InMemoryUserEmails,
  PlainCodeHasher,
} from './identity.fakes.js';
import { GroupsOfUserQuery, ListEmailsQuery } from './queries.js';

const person = (email: string): Person => ({
  email,
  emailVerified: true,
  verifiedEmails: [],
  ban: null,
});

function hub() {
  const emails = new InMemoryUserEmails(
    new Map([
      ['bo', 'bo@gmail.com'],
      ['ana', 'ana@ftn.uns.ac.rs'],
      ['di', 'di@ftn.uns.ac.rs'],
    ]),
    // di signed up and never confirmed
    new Set(['di']),
  );
  const groups = new InMemoryGroups(
    new Map([
      ['bo', person('bo@gmail.com')],
      ['ana', person('ana@ftn.uns.ac.rs')],
      ['cy', person('cy@gmail.com')],
    ]),
    emails,
  );
  const ftn = new Group('ftn', 'ftn', 'FTN', ['uns.ac.rs', 'ftn.uns.ac.rs']);
  const lab = new Group('lab', 'lab', 'Lab', []);
  groups.byId.set(ftn.id, ftn);
  groups.byId.set(lab.id, lab);
  const mailer = new FakeMailer();
  const limits = new InMemoryAddressLimits();
  const hasher = new PlainCodeHasher();
  const epoch = new InMemoryGroupEpoch();
  const published: unknown[] = [];
  const changes = new MembershipChanges(epoch, {
    publish: (e: unknown) => published.push(e),
  } as unknown as EventBus);
  return {
    emails,
    groups,
    limits,
    mailer,
    epoch,
    published,
    add: (userId: string, email: string) =>
      new AddEmailHandler(emails, limits, hasher, mailer).execute(
        new AddEmailCommand(userId, email),
      ),
    verify: (userId: string, email: string, code: string) =>
      new VerifyEmailHandler(emails, limits, hasher, changes).execute(
        new VerifyEmailCommand(userId, email, code),
      ),
    remove: (userId: string, email: string) =>
      new RemoveEmailHandler(emails, changes).execute(
        new RemoveEmailCommand(userId, email),
      ),
    list: (userId: string) =>
      new ListEmailsHandler(emails).execute(new ListEmailsQuery(userId)),
    groupsOf: (userId: string) =>
      new GroupsOfUserHandler(groups).execute(new GroupsOfUserQuery(userId)),
  };
}

const start = new Date('2026-12-11T10:00Z');
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: start }));
afterEach(() => vi.useRealTimers());
const after = (ms: number) => vi.setSystemTime(Date.now() + ms);

const wrongFor = (code: string) => (code === '000000' ? '111111' : '000000');

describe('adding a school email', () => {
  it('mails a code to it, and lists it as waiting', async () => {
    const { add, list, mailer } = hub();

    const added = await add('bo', ' Bo@FTN.uns.ac.rs ');

    expect(added).toMatchObject({
      email: 'bo@ftn.uns.ac.rs',
      verifiedAt: null,
    });
    expect(mailer.codeTo('bo@ftn.uns.ac.rs')).toMatch(/^\d{6}$/);
    expect(await list('bo')).toEqual([added]);
  });

  it('changes no group until it is verified', async () => {
    const { add, groupsOf, epoch } = hub();

    await add('bo', 'bo@ftn.uns.ac.rs');

    expect(await groupsOf('bo')).toEqual([ALL_GROUP]);
    expect(epoch.n).toBe(0);
  });

  it("refuses the user's own primary and one they verified, and tells nothing of others'", async () => {
    const { add, verify, mailer } = hub();

    await expect(add('bo', 'bo@gmail.com')).rejects.toBeInstanceOf(
      EmailIsPrimaryError,
    );
    await add('bo', 'bo@ftn.uns.ac.rs');
    await verify('bo', 'bo@ftn.uns.ac.rs', mailer.codeTo('bo@ftn.uns.ac.rs')!);
    await expect(add('bo', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      EmailAlreadyAddedError,
    );
    // another's primary, or another's verified: a code goes, as for any
    await expect(add('cy', 'ana@ftn.uns.ac.rs')).resolves.toBeDefined();
    after(RESEND_AFTER_MS);
    await expect(add('cy', 'bo@ftn.uns.ac.rs')).resolves.toBeDefined();
  });

  it('sends a code to an address once a minute, whoever asks, a removal forgetting nothing', async () => {
    const { add, remove, mailer } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');

    await expect(add('bo', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      CodeSentRecentlyError,
    );
    await remove('bo', 'bo@ftn.uns.ac.rs');
    await expect(add('bo', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      CodeSentRecentlyError,
    );
    await expect(add('cy', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      CodeSentRecentlyError,
    );
    after(RESEND_AFTER_MS);
    await add('bo', 'bo@ftn.uns.ac.rs');
    expect(mailer.sent).toHaveLength(2);
  });

  it(`sends an address ${CODES_PER_ADDRESS} codes a day`, async () => {
    const { add, remove } = hub();
    for (let i = 0; i < CODES_PER_ADDRESS; i++) {
      await add('bo', 'bo@ftn.uns.ac.rs');
      await remove('bo', 'bo@ftn.uns.ac.rs');
      after(RESEND_AFTER_MS);
    }

    await expect(add('bo', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      TooManyCodesError,
    );
    after(24 * 60 * 60 * 1000);
    await expect(add('bo', 'bo@ftn.uns.ac.rs')).resolves.toBeDefined();
  });

  it(`takes ${MAX_EMAILS} addresses per user`, async () => {
    const { add } = hub();
    for (let i = 0; i < MAX_EMAILS; i++) await add('bo', `bo${i}@uns.ac.rs`);

    await expect(add('bo', 'bo9@uns.ac.rs')).rejects.toBeInstanceOf(
      TooManyEmailsError,
    );
  });
});

describe('verifying it', () => {
  it('puts the user in the groups of its domain, before it answers', async () => {
    const { add, verify, groupsOf, mailer, epoch, published } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');

    const verified = await verify(
      'bo',
      'BO@ftn.uns.ac.rs',
      mailer.codeTo('bo@ftn.uns.ac.rs')!,
    );

    expect(verified).toEqual({
      email: 'bo@ftn.uns.ac.rs',
      verifiedAt: start,
      codeExpiresAt: null,
    });
    expect(await groupsOf('bo')).toEqual([ALL_GROUP, 'ftn']);
    expect(epoch.n).toBe(1);
    expect(published).toEqual([
      new GroupMembershipChangedEvent(ALL_GROUP, 'bo'),
    ]);
  });

  it('spends a try on a wrong code, says how many are left, and takes no right one after the last', async () => {
    const { add, verify, list, mailer, groupsOf } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');
    const code = mailer.codeTo('bo@ftn.uns.ac.rs')!;

    for (let left = CODE_ATTEMPTS - 1; left >= 0; left--)
      await expect(
        verify('bo', 'bo@ftn.uns.ac.rs', wrongFor(code)),
      ).rejects.toEqual(new CodeWrongError(left));
    await expect(verify('bo', 'bo@ftn.uns.ac.rs', code)).rejects.toBeInstanceOf(
      CodeDeadError,
    );
    expect((await list('bo'))[0].codeExpiresAt).toBeNull();
    expect(await groupsOf('bo')).toEqual([ALL_GROUP]);
  });

  it('spends no try of a new code on a wrong try of the one it replaced', async () => {
    const { add, emails, list } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');
    const old = (await emails.find('bo', 'bo@ftn.uns.ac.rs'))!.code!.hash;
    after(RESEND_AFTER_MS);
    await add('bo', 'bo@ftn.uns.ac.rs');

    expect(
      await emails.spendTry('bo', 'bo@ftn.uns.ac.rs', old, new Date()),
    ).toBeNull();
    expect((await list('bo'))[0].codeExpiresAt).not.toBeNull();
    expect((await emails.find('bo', 'bo@ftn.uns.ac.rs'))!.code!.attempts).toBe(
      0,
    );
  });

  it('takes no code past ten minutes', async () => {
    const { add, verify, mailer } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');
    after(10 * 60 * 1000);

    await expect(
      verify('bo', 'bo@ftn.uns.ac.rs', mailer.codeTo('bo@ftn.uns.ac.rs')!),
    ).rejects.toBeInstanceOf(CodeDeadError);
  });

  it(`takes no code of an address from a user past ${FAILED_TRIES_PER_ADDRESS} wrong tries of theirs a day, removed and added again or not`, async () => {
    const { add, remove, verify, mailer } = hub();
    let failed = 0;
    while (failed < FAILED_TRIES_PER_ADDRESS) {
      await add('bo', 'bo@ftn.uns.ac.rs');
      const code = mailer.codeTo('bo@ftn.uns.ac.rs')!;
      for (
        let i = 0;
        i < CODE_ATTEMPTS && failed < FAILED_TRIES_PER_ADDRESS;
        i++
      ) {
        await verify('bo', 'bo@ftn.uns.ac.rs', wrongFor(code)).catch(() => {});
        failed++;
      }
      await remove('bo', 'bo@ftn.uns.ac.rs');
      after(RESEND_AFTER_MS);
    }

    await add('bo', 'bo@ftn.uns.ac.rs');
    await expect(
      verify('bo', 'bo@ftn.uns.ac.rs', mailer.codeTo('bo@ftn.uns.ac.rs')!),
    ).rejects.toBeInstanceOf(CodeDeadError);
    // whose it is still proves it: another's guesses lock out nobody else
    after(RESEND_AFTER_MS);
    await add('cy', 'bo@ftn.uns.ac.rs');
    await expect(
      verify('cy', 'bo@ftn.uns.ac.rs', mailer.codeTo('bo@ftn.uns.ac.rs')!),
    ).resolves.toBeDefined();
  });

  it("counts no wrong try of a dead code against the user's day", async () => {
    const { add, verify, limits } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');
    after(10 * 60 * 1000);

    for (let i = 0; i < 3; i++)
      await expect(
        verify('bo', 'bo@ftn.uns.ac.rs', '000000'),
      ).rejects.toBeInstanceOf(CodeDeadError);
    expect(await limits.failures('bo@ftn.uns.ac.rs', 'bo')).toBe(0);
  });

  it('spends one try each for wrong tries at once, and none undoes a right one', async () => {
    const { add, verify, list, mailer } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');
    const code = mailer.codeTo('bo@ftn.uns.ac.rs')!;

    const tries = await Promise.allSettled([
      verify('bo', 'bo@ftn.uns.ac.rs', wrongFor(code)),
      verify('bo', 'bo@ftn.uns.ac.rs', code),
      verify('bo', 'bo@ftn.uns.ac.rs', wrongFor(code)),
    ]);

    expect(tries.map((t) => t.status)).toEqual([
      'rejected',
      'fulfilled',
      'rejected',
    ]);
    expect((await list('bo'))[0].verifiedAt).toEqual(start);
  });

  it('refuses one another user verified since the code was sent, but not an address someone signed up with and never confirmed', async () => {
    const { add, verify, mailer } = hub();
    await add('bo', 'x@ftn.uns.ac.rs');
    const bos = mailer.codeTo('x@ftn.uns.ac.rs')!;
    after(RESEND_AFTER_MS);
    await add('cy', 'x@ftn.uns.ac.rs');
    await verify('cy', 'x@ftn.uns.ac.rs', mailer.codeTo('x@ftn.uns.ac.rs')!);

    await expect(verify('bo', 'x@ftn.uns.ac.rs', bos)).rejects.toBeInstanceOf(
      EmailTakenError,
    );

    await add('bo', 'di@ftn.uns.ac.rs');
    await expect(
      verify('bo', 'di@ftn.uns.ac.rs', mailer.codeTo('di@ftn.uns.ac.rs')!),
    ).resolves.toBeDefined();
  });

  it('is a 404 for an address never added', async () => {
    const { verify } = hub();
    await expect(
      verify('bo', 'bo@ftn.uns.ac.rs', '123456'),
    ).rejects.toBeInstanceOf(EmailNotFoundError);
  });
});

describe('removing it', () => {
  it('takes the user out of the groups it put them in', async () => {
    const { add, verify, remove, groupsOf, mailer, epoch } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');
    await verify('bo', 'bo@ftn.uns.ac.rs', mailer.codeTo('bo@ftn.uns.ac.rs')!);

    await remove('bo', 'bo@ftn.uns.ac.rs');

    expect(await groupsOf('bo')).toEqual([ALL_GROUP]);
    expect(epoch.n).toBe(2);
  });

  it('moves no epoch for one still waiting, and is a 404 for none', async () => {
    const { add, remove, epoch } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');

    await remove('bo', 'bo@ftn.uns.ac.rs');
    expect(epoch.n).toBe(0);
    await expect(remove('bo', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      EmailNotFoundError,
    );
  });
});
