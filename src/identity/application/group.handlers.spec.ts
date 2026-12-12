import { Ban } from '../domain/ban.js';
import { UnknownUserError } from '../domain/errors.js';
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
} from './commands.js';
import {
  AddMemberHandler,
  CreateGroupHandler,
  DeleteGroupHandler,
  GroupsOfUserHandler,
  ListGroupMembersHandler,
  RemoveMemberHandler,
  UpdateGroupHandler,
} from './group.handlers.js';
import { GroupsOfUserQuery, ListGroupMembersQuery } from './queries.js';
import { InMemoryGroups } from './identity.fakes.js';

const person = (email: string, extra: Partial<Person> = {}): Person => ({
  email,
  emailVerified: true,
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
  return {
    groups,
    create: (slug = 'ftn', emailDomains: string[] = []) =>
      new CreateGroupHandler(groups).execute(
        new CreateGroupCommand({
          slug,
          name: slug.toUpperCase(),
          emailDomains,
        }),
      ),
    update: (id: string, data: { name?: string; emailDomains?: string[] }) =>
      new UpdateGroupHandler(groups).execute(new UpdateGroupCommand(id, data)),
    remove: (id: string) =>
      new DeleteGroupHandler(groups).execute(new DeleteGroupCommand(id)),
    add: (groupId: string, userId: string) =>
      new AddMemberHandler(groups).execute(
        new AddMemberCommand(groupId, userId),
      ),
    drop: (groupId: string, userId: string) =>
      new RemoveMemberHandler(groups).execute(
        new RemoveMemberCommand(groupId, userId),
      ),
    groupsOf: (userId: string) =>
      new GroupsOfUserHandler(groups).execute(new GroupsOfUserQuery(userId)),
    members: (groupId: string) =>
      new ListGroupMembersHandler(groups).execute(
        new ListGroupMembersQuery(groupId, 50, 0),
      ),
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

  it('refuses putting in a user or into a group that is not there', async () => {
    const { create, add } = hub();
    const { id } = await create();

    await expect(add(id, 'nobody')).rejects.toBeInstanceOf(UnknownUserError);
    await expect(add('nope', 'bo')).rejects.toBeInstanceOf(GroupNotFoundError);
  });
});
