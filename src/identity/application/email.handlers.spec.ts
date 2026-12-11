import { EventBus } from '@nestjs/cqrs';
import {
  CODE_ATTEMPTS,
  CodeDeadError,
  CodeSentRecentlyError,
  CodeWrongError,
  EmailAlreadyAddedError,
  EmailIsPrimaryError,
  EmailNotFoundError,
  EmailTakenError,
  MAX_EMAILS,
  RESEND_AFTER_MS,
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
import {
  GroupsOfUserHandler,
  MembershipChanges,
  OwnGroupsHandler,
} from './group.handlers.js';
import {
  FakeMailer,
  InMemoryGroupEpoch,
  InMemoryGroups,
  InMemoryUserEmails,
} from './identity.fakes.js';
import {
  GroupsOfUserQuery,
  ListEmailsQuery,
  OwnGroupsQuery,
} from './queries.js';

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
    ]),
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
  const epoch = new InMemoryGroupEpoch();
  const published: unknown[] = [];
  const changes = new MembershipChanges(epoch, {
    publish: (e: unknown) => published.push(e),
  } as unknown as EventBus);
  return {
    emails,
    groups,
    mailer,
    epoch,
    published,
    add: (userId: string, email: string) =>
      new AddEmailHandler(emails, mailer).execute(
        new AddEmailCommand(userId, email),
      ),
    verify: (userId: string, email: string, code: string) =>
      new VerifyEmailHandler(emails, changes).execute(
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
    own: (userId: string) =>
      new OwnGroupsHandler(groups).execute(new OwnGroupsQuery(userId)),
  };
}

beforeEach(() =>
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T10:00Z') }),
);
afterEach(() => vi.useRealTimers());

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

  it("refuses another's address, the user's own primary, and one verified already", async () => {
    const { add, verify, mailer } = hub();

    await expect(add('bo', 'ana@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      EmailTakenError,
    );
    await expect(add('bo', 'bo@gmail.com')).rejects.toBeInstanceOf(
      EmailIsPrimaryError,
    );
    await add('bo', 'bo@ftn.uns.ac.rs');
    await verify('bo', 'bo@ftn.uns.ac.rs', mailer.codeTo('bo@ftn.uns.ac.rs')!);
    await expect(add('bo', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      EmailAlreadyAddedError,
    );
    await expect(add('cy', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      EmailTakenError,
    );
  });

  it('sends a new code once a minute at most', async () => {
    const { add, mailer } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');

    await expect(add('bo', 'bo@ftn.uns.ac.rs')).rejects.toBeInstanceOf(
      CodeSentRecentlyError,
    );
    vi.advanceTimersByTime(RESEND_AFTER_MS);
    await add('bo', 'bo@ftn.uns.ac.rs');
    expect(mailer.sent).toHaveLength(2);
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

    expect(verified.verifiedAt).toEqual(new Date('2026-12-11T10:00Z'));
    expect(verified.codeExpiresAt).toBeNull();
    expect(await groupsOf('bo')).toEqual([ALL_GROUP, 'ftn']);
    expect(epoch.n).toBe(1);
    expect(published).toEqual([
      new GroupMembershipChangedEvent(ALL_GROUP, 'bo'),
    ]);
  });

  it('spends a try on a wrong code, saved, and refuses the right one after the last', async () => {
    const { add, verify, list, mailer, groupsOf } = hub();
    await add('bo', 'bo@ftn.uns.ac.rs');
    const code = mailer.codeTo('bo@ftn.uns.ac.rs')!;
    const wrong = code === '000000' ? '111111' : '000000';

    await expect(verify('bo', 'bo@ftn.uns.ac.rs', wrong)).rejects.toEqual(
      new CodeWrongError(CODE_ATTEMPTS - 1),
    );
    for (let i = 1; i < CODE_ATTEMPTS; i++)
      await expect(
        verify('bo', 'bo@ftn.uns.ac.rs', wrong),
      ).rejects.toBeInstanceOf(CodeWrongError);
    await expect(verify('bo', 'bo@ftn.uns.ac.rs', code)).rejects.toBeInstanceOf(
      CodeDeadError,
    );
    expect((await list('bo'))[0].codeExpiresAt).toBeNull();
    expect(await groupsOf('bo')).toEqual([ALL_GROUP]);
  });

  it('refuses one another user verified since the code was sent', async () => {
    const { add, verify, mailer } = hub();
    await add('bo', 'x@ftn.uns.ac.rs');
    const bos = mailer.codeTo('x@ftn.uns.ac.rs')!;
    await add('cy', 'x@ftn.uns.ac.rs');
    await verify('cy', 'x@ftn.uns.ac.rs', mailer.codeTo('x@ftn.uns.ac.rs')!);

    await expect(verify('bo', 'x@ftn.uns.ac.rs', bos)).rejects.toBeInstanceOf(
      EmailTakenError,
    );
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

describe('the groups that concern a user', () => {
  it('are those by email, member or not, and the ones they are in', async () => {
    const { own, groups } = hub();

    expect(await own('bo')).toEqual([
      {
        id: 'ftn',
        name: 'FTN',
        emailDomains: ['uns.ac.rs', 'ftn.uns.ac.rs'],
        member: false,
      },
    ]);
    expect((await own('ana')).map((g) => [g.id, g.member])).toEqual([
      ['ftn', true],
    ]);
    await groups.addMember('lab', 'bo');
    expect((await own('bo')).map((g) => [g.id, g.member])).toEqual([
      ['ftn', false],
      ['lab', true],
    ]);
  });
});
