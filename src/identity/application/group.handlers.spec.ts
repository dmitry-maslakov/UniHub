import { EventBus } from '@nestjs/cqrs';
import { Ban } from '../domain/ban.js';
import { UnknownUserError } from '../domain/errors.js';
import { GroupMembershipChangedEvent } from '../domain/events.js';
import {
  ALL_GROUP,
  GroupNotFoundError,
  GroupSlugTakenError,
  InvalidEmailDomainError,
  ReservedGroupError,
  type Person,
} from '../domain/groups.js';
import {
  AddMemberCommand,
  CreateGroupCommand,
  DeleteGroupCommand,
  RemoveMemberCommand,
  UpdateGroupCommand,
  UserStandingChangedCommand,
} from './commands.js';
import {
  AddMemberHandler,
  CreateGroupHandler,
  DeleteGroupHandler,
  GroupsOfUserHandler,
  ListGroupMembersHandler,
  MembershipChanges,
  OwnGroupsHandler,
  RemoveMemberHandler,
  UpdateGroupHandler,
  UserStandingChangedHandler,
} from './group.handlers.js';
import {
  GroupsOfUserQuery,
  ListGroupMembersQuery,
  OwnGroupsQuery,
} from './queries.js';
import { InMemoryGroupEpoch, InMemoryGroups } from './identity.fakes.js';

const person = (email: string, extra: Partial<Person> = {}): Person => ({
  email,
  emailVerified: true,
  verifiedEmails: [],
  ban: null,
  ...extra,
});

function hub() {
  const groups = new InMemoryGroups(
    new Map([
      ['ana', person('ana@ftn.uns.ac.rs')],
      ['bo', person('bo@gmail.com')],
    ]),
  );
  const epoch = new InMemoryGroupEpoch();
  const published: unknown[] = [];
  const changes = new MembershipChanges(epoch, {
    publish: (e: unknown) => published.push(e),
  } as unknown as EventBus);
  return {
    groups,
    epoch,
    published,
    create: (slug = 'ftn', emailDomains: string[] = []) =>
      new CreateGroupHandler(groups, changes).execute(
        new CreateGroupCommand({
          slug,
          name: slug.toUpperCase(),
          emailDomains,
        }),
      ),
    update: (id: string, data: { name?: string; emailDomains?: string[] }) =>
      new UpdateGroupHandler(groups, changes).execute(
        new UpdateGroupCommand(id, data),
      ),
    remove: (id: string) =>
      new DeleteGroupHandler(groups, changes).execute(
        new DeleteGroupCommand(id),
      ),
    add: (groupId: string, userId: string) =>
      new AddMemberHandler(groups, changes).execute(
        new AddMemberCommand(groupId, userId),
      ),
    drop: (groupId: string, userId: string) =>
      new RemoveMemberHandler(groups, changes).execute(
        new RemoveMemberCommand(groupId, userId),
      ),
    groupsOf: (userId: string) =>
      new GroupsOfUserHandler(groups).execute(new GroupsOfUserQuery(userId)),
    members: (groupId: string) =>
      new ListGroupMembersHandler(groups).execute(
        new ListGroupMembersQuery(groupId, 50, 0),
      ),
    own: (userId: string) =>
      new OwnGroupsHandler(groups).execute(new OwnGroupsQuery(userId)),
  };
}

describe('groups', () => {
  it('are made with domains normalized, and `all` or a taken slug refused', async () => {
    const { create, groups } = hub();

    const { id } = await create('ftn', ['@FTN.uns.ac.rs']);
    expect((await groups.findById(id))?.emailDomains).toEqual([
      'ftn.uns.ac.rs',
    ]);
    await expect(create('ftn')).rejects.toBeInstanceOf(GroupSlugTakenError);
    await expect(create('all')).rejects.toBeInstanceOf(ReservedGroupError);
    await expect(create('x', ['com'])).rejects.toBeInstanceOf(
      InvalidEmailDomainError,
    );
  });

  it('are changed and deleted, an unknown one refused', async () => {
    const { create, update, remove, groups } = hub();
    const { id } = await create();

    await update(id, { name: 'Faculty' });
    expect((await groups.findById(id))?.name).toBe('Faculty');
    await remove(id);
    expect(await groups.findById(id)).toBeNull();
    await expect(update(id, { name: 'x' })).rejects.toBeInstanceOf(
      GroupNotFoundError,
    );
    await expect(remove(id)).rejects.toBeInstanceOf(GroupNotFoundError);
  });
});

describe('who is in which group', () => {
  it('is everyone in `all`, and no one in a group not theirs', async () => {
    const { create, groupsOf } = hub();
    await create();

    expect(await groupsOf('bo')).toEqual([ALL_GROUP]);
  });

  it('is by the email rule, with no list', async () => {
    const { create, groupsOf } = hub();
    const { id } = await create('ftn', ['ftn.uns.ac.rs']);

    expect(await groupsOf('ana')).toEqual([ALL_GROUP, id]);
    expect(await groupsOf('bo')).toEqual([ALL_GROUP]);
  });

  it('is by the list for one the rule does not take (an FTN student on a private address)', async () => {
    const { create, add, drop, groupsOf } = hub();
    const { id } = await create('ftn', ['ftn.uns.ac.rs']);

    await add(id, 'bo');
    expect(await groupsOf('bo')).toEqual([ALL_GROUP, id]);
    await drop(id, 'bo');
    expect(await groupsOf('bo')).toEqual([ALL_GROUP]);
  });

  it('follows a change of the rule at once, for everyone it takes', async () => {
    const { create, update, groupsOf } = hub();
    const { id } = await create('ftn', ['ftn.uns.ac.rs']);

    await update(id, { emailDomains: ['gmail.com'] });
    expect(await groupsOf('ana')).toEqual([ALL_GROUP]);
    expect(await groupsOf('bo')).toEqual([ALL_GROUP, id]);
  });

  it('is nothing for a banned user, and an error for an unknown one', async () => {
    const { create, groups, groupsOf } = hub();
    await create('ftn', ['ftn.uns.ac.rs']);
    groups.people.set(
      'ana',
      person('ana@ftn.uns.ac.rs', { ban: new Ban(null) }),
    );

    expect(await groupsOf('ana')).toEqual([]);
    await expect(groupsOf('nobody')).rejects.toBeInstanceOf(UnknownUserError);
  });

  it('is listed with each member by the way they are in', async () => {
    const { create, add, members } = hub();
    const { id } = await create('ftn', ['ftn.uns.ac.rs']);
    await add(id, 'bo');

    expect(await members(id)).toEqual([
      {
        userId: 'ana',
        name: 'ana',
        email: 'ana@ftn.uns.ac.rs',
        source: 'rule',
      },
      { userId: 'bo', name: 'bo', email: 'bo@gmail.com', source: 'manual' },
    ]);
    await expect(members('nope')).rejects.toBeInstanceOf(GroupNotFoundError);
  });
});

describe('the epoch of memberships', () => {
  it('goes up with each member put in or taken out, before the command answers', async () => {
    const { create, add, drop, epoch, published } = hub();
    const { id } = await create();
    const created = epoch.n;

    await add(id, 'bo');
    expect(epoch.n).toBe(created + 1);
    await drop(id, 'bo');
    expect(epoch.n).toBe(created + 2);
    expect(published.at(-1)).toEqual(new GroupMembershipChangedEvent(id, 'bo'));
  });

  it('stays where it is for a change that moved nobody', async () => {
    const { create, add, drop, epoch } = hub();
    const { id } = await create();
    await add(id, 'bo');
    const before = epoch.n;

    expect((await add(id, 'bo')).changed).toBe(false);
    expect((await drop(id, 'ana')).changed).toBe(false);
    expect(epoch.n).toBe(before);
  });

  it('goes up with a new rule, and not with a new name', async () => {
    const { create, update, epoch } = hub();
    const { id } = await create();
    const before = epoch.n;

    await update(id, { name: 'Faculty' });
    expect(epoch.n).toBe(before);
    await update(id, { emailDomains: ['ftn.uns.ac.rs'] });
    expect(epoch.n).toBe(before + 1);
  });

  it('goes up when a group goes', async () => {
    const { create, remove, epoch } = hub();
    const { id } = await create();
    const before = epoch.n;

    await remove(id);
    expect(epoch.n).toBe(before + 1);
  });

  it('refuses a user or a group that is not there, and leaves it', async () => {
    const { create, add, epoch } = hub();
    const { id } = await create();
    const before = epoch.n;

    await expect(add(id, 'nobody')).rejects.toBeInstanceOf(UnknownUserError);
    await expect(add('nope', 'bo')).rejects.toBeInstanceOf(GroupNotFoundError);
    expect(epoch.n).toBe(before);
  });
});

describe("a user's standing", () => {
  it('raises the epoch and says their groups may have changed', async () => {
    const { epoch, published } = hub();
    const changes = new MembershipChanges(epoch, {
      publish: (e: unknown) => published.push(e),
    } as unknown as EventBus);

    await new UserStandingChangedHandler(changes).execute(
      new UserStandingChangedCommand('ana'),
    );

    expect(epoch.n).toBe(1);
    expect(published).toEqual([
      new GroupMembershipChangedEvent(ALL_GROUP, 'ana'),
    ]);
  });
});

describe('the groups that concern a user', () => {
  it('are the ones by email for someone in none', async () => {
    const { create, own } = hub();
    const { id } = await create('ftn', ['uns.ac.rs', 'ftn.uns.ac.rs']);
    await create('lab');

    expect(await own('bo')).toEqual([
      {
        id,
        name: 'FTN',
        emailDomains: ['uns.ac.rs', 'ftn.uns.ac.rs'],
        member: false,
      },
    ]);
  });

  it('are only their own for a member of any, by email or by hand', async () => {
    const { create, add, own } = hub();
    const ftn = await create('ftn', ['ftn.uns.ac.rs']);
    const lab = await create('lab');

    expect((await own('ana')).map((g) => [g.id, g.member])).toEqual([
      [ftn.id, true],
    ]);
    await add(lab.id, 'bo');
    expect((await own('bo')).map((g) => [g.id, g.member])).toEqual([
      [lab.id, true],
    ]);
  });
});
