import { AccessTokens, type TokenCheck } from '../domain/access-tokens.js';
import type { TokenRequest } from '../domain/agent-credential.js';
import { ApiKeys } from '../domain/api-keys.js';
import {
  Group,
  GroupRepository,
  GroupSlugTakenError,
  type Person,
} from '../domain/groups.js';
import { ReaderRepository, type Reader } from '../domain/reader.js';

// In-memory ports for the application's unit tests.

export class InMemoryReaders extends ReaderRepository {
  constructor(readonly byId = new Map<string, Reader>()) {
    super();
  }

  async findById(userId: string) {
    return this.byId.get(userId) ?? null;
  }
}

// keys by their secret
export class FakeApiKeys extends ApiKeys {
  constructor(
    readonly byKey = new Map<string, { keyId: string; userId: string }>(),
  ) {
    super();
  }

  async verify(key: string) {
    return this.byKey.get(key) ?? null;
  }
}

// what each token checks as, by the Authorization it comes in
export class FakeAccessTokens extends AccessTokens {
  constructor(readonly byAuthorization = new Map<string, TokenCheck>()) {
    super();
  }

  async verify({ authorization }: TokenRequest) {
    return this.byAuthorization.get(authorization) ?? null;
  }
}

// groups by id, manual members as "group:user", people by user id
export class InMemoryGroups extends GroupRepository {
  readonly byId = new Map<string, Group>();
  readonly manual = new Set<string>();
  private next = 0;

  constructor(readonly people = new Map<string, Person & { name?: string }>()) {
    super();
  }

  async list() {
    return [...this.byId.values()];
  }

  async findById(id: string) {
    return this.byId.get(id) ?? null;
  }

  async create(data: {
    slug: string;
    name: string;
    emailDomains: readonly string[];
  }) {
    if ([...this.byId.values()].some((g) => g.slug === data.slug))
      throw new GroupSlugTakenError(data.slug);
    const group = new Group(
      `g${++this.next}`,
      data.slug,
      data.name,
      data.emailDomains,
    );
    this.byId.set(group.id, group);
    return group;
  }

  async update(
    id: string,
    data: { name?: string; emailDomains?: readonly string[] },
  ) {
    const was = this.byId.get(id);
    if (!was) return null;
    const group = new Group(
      id,
      was.slug,
      data.name ?? was.name,
      data.emailDomains ?? was.emailDomains,
    );
    this.byId.set(id, group);
    return group;
  }

  async delete(id: string) {
    for (const key of this.manual)
      if (key.startsWith(`${id}:`)) this.manual.delete(key);
    return this.byId.delete(id);
  }

  async addMember(groupId: string, userId: string) {
    const had = this.manual.has(`${groupId}:${userId}`);
    this.manual.add(`${groupId}:${userId}`);
    return !had;
  }

  async removeMember(groupId: string, userId: string) {
    return this.manual.delete(`${groupId}:${userId}`);
  }

  async manualGroupIds(userId: string) {
    return new Set(
      [...this.manual]
        .filter((key) => key.endsWith(`:${userId}`))
        .map((key) => key.slice(0, -userId.length - 1)),
    );
  }

  async findPerson(userId: string) {
    return this.people.get(userId) ?? null;
  }

  async members(
    group: Group,
    { limit, offset }: { limit: number; offset: number },
  ) {
    return [...this.people]
      .map(([userId, person]) => ({
        userId,
        name: person.name ?? userId,
        email: person.email,
        source: this.manual.has(`${group.id}:${userId}`)
          ? ('manual' as const)
          : group.matches(person)
            ? ('rule' as const)
            : null,
      }))
      .flatMap((m) => (m.source ? [{ ...m, source: m.source }] : []))
      .sort((a, b) => a.email.localeCompare(b.email))
      .slice(offset, offset + limit);
  }
}
