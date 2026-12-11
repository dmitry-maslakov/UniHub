import { AccessTokens, type TokenCheck } from '../domain/access-tokens.js';
import type { TokenRequest } from '../domain/agent-credential.js';
import { ApiKeys } from '../domain/api-keys.js';
import { CourseAccessRepository } from '../domain/course-access.js';
import {
  Group,
  GroupEpoch,
  GroupRepository,
  GroupSlugTakenError,
  type Person,
} from '../domain/groups.js';
import { ReaderRepository, type Reader } from '../domain/reader.js';
import {
  AddressLimits,
  CodeHasher,
  EmailTakenError,
  UserEmail,
  UserEmailRepository,
  type PendingCode,
} from '../domain/emails.js';
import type { Mail, Mailer } from '../domain/mailer.js';

// In-memory ports for the application's unit tests.

export class InMemoryReaders extends ReaderRepository {
  constructor(readonly byId = new Map<string, Reader>()) {
    super();
  }

  async findById(userId: string) {
    return this.byId.get(userId) ?? null;
  }
}

// grants as "user:course"
export class InMemoryCourseAccess extends CourseAccessRepository {
  readonly grants = new Set<string>();

  async grant(userId: string, courseId: string) {
    const had = this.grants.has(`${userId}:${courseId}`);
    this.grants.add(`${userId}:${courseId}`);
    return !had;
  }

  async revoke(userId: string, courseId: string) {
    return this.grants.delete(`${userId}:${courseId}`);
  }

  async courseIds(userId: string) {
    return [...this.grants]
      .filter((grant) => grant.startsWith(`${userId}:`))
      .map((grant) => grant.slice(userId.length + 1));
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

export class InMemoryGroupEpoch extends GroupEpoch {
  n = 0;

  async current() {
    return this.n;
  }

  async bump() {
    return ++this.n;
  }
}

// groups by id, manual members as "group:user", people by user id; their
// verified school emails from `emails`, when given
export class InMemoryGroups extends GroupRepository {
  readonly byId = new Map<string, Group>();
  readonly manual = new Set<string>();
  private next = 0;

  constructor(
    readonly people = new Map<string, Person & { name?: string }>(),
    readonly emails?: InMemoryUserEmails,
  ) {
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
    const person = this.people.get(userId);
    if (!person || !this.emails) return person ?? null;
    const verified = (await this.emails.listOf(userId))
      .filter((email) => email.verifiedAt)
      .map((email) => email.email);
    return {
      ...person,
      verifiedEmails: [...person.verifiedEmails, ...verified],
    };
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

// school emails by "user:email", users' primaries (verified) by user id;
// each change made as the database's conditional statements make it
export class InMemoryUserEmails extends UserEmailRepository {
  readonly rows = new Map<string, UserEmail>();

  constructor(
    readonly primaries = new Map<string, string>(),
    // signed up with, never confirmed: holds nothing
    readonly unverified = new Set<string>(),
  ) {
    super();
  }

  async listOf(userId: string) {
    return [...this.rows.values()].filter((e) => e.userId === userId);
  }

  async find(userId: string, email: string) {
    return this.rows.get(`${userId}:${email}`) ?? null;
  }

  async primaryOf(userId: string) {
    return this.primaries.get(userId) ?? null;
  }

  async addPending(email: UserEmail) {
    const key = `${email.userId}:${email.email}`;
    if (this.rows.has(key)) return false;
    this.rows.set(key, email);
    return true;
  }

  async reissue(userId: string, email: string, code: PendingCode) {
    const had = this.rows.get(`${userId}:${email}`);
    if (!had || had.verifiedAt) return false;
    this.rows.set(
      `${userId}:${email}`,
      new UserEmail(userId, email, null, code),
    );
    return true;
  }

  async spendTry(userId: string, email: string, codeHash: string, now: Date) {
    const had = this.rows.get(`${userId}:${email}`);
    if (!had || had.attemptsLeft(now) === 0 || had.code!.hash !== codeHash)
      return null;
    const code = { ...had.code!, attempts: had.code!.attempts + 1 };
    this.rows.set(
      `${userId}:${email}`,
      new UserEmail(userId, email, null, code),
    );
    return code.attempts;
  }

  async markVerified(userId: string, email: string, hash: string, now: Date) {
    const had = this.rows.get(`${userId}:${email}`);
    if (!had || had.attemptsLeft(now) === 0 || had.code!.hash !== hash)
      return false;
    if (
      [...this.rows.values()].some(
        (e) => e.email === email && e.userId !== userId && e.verifiedAt,
      )
    )
      throw new EmailTakenError(email);
    this.rows.set(`${userId}:${email}`, new UserEmail(userId, email, now));
    return true;
  }

  async remove(userId: string, email: string) {
    const had = this.rows.get(`${userId}:${email}`) ?? null;
    this.rows.delete(`${userId}:${email}`);
    return had;
  }

  async holderOf(email: string) {
    for (const [userId, primary] of this.primaries)
      if (primary === email && !this.unverified.has(userId))
        return { userId, primary: true };
    const extra = [...this.rows.values()].find(
      (e) => e.email === email && e.verifiedAt,
    );
    return extra ? { userId: extra.userId, primary: false } : null;
  }
}

// counters by address, their windows on the clock (fake timers)
export class InMemoryAddressLimits extends AddressLimits {
  private readonly hits = new Map<string, { count: number; until: number }>();

  private live(key: string) {
    const hit = this.hits.get(key);
    return hit && hit.until > Date.now() ? hit : undefined;
  }

  private hit(key: string, windowMs: number) {
    const hit = this.live(key) ?? { count: 0, until: Date.now() + windowMs };
    hit.count++;
    this.hits.set(key, hit);
    return hit.count;
  }

  async sending(
    address: string,
    { cooldownMs, windowMs }: { cooldownMs: number; windowMs: number },
  ) {
    if (this.live(`cooldown:${address}`))
      return { recent: true, sent: this.live(`sent:${address}`)?.count ?? 0 };
    this.hit(`cooldown:${address}`, cooldownMs);
    return { recent: false, sent: this.hit(`sent:${address}`, windowMs) };
  }

  async failed(address: string, userId: string, windowMs: number) {
    return this.hit(`failed:${userId}:${address}`, windowMs);
  }

  async failures(address: string, userId: string) {
    return this.live(`failed:${userId}:${address}`)?.count ?? 0;
  }
}

// a hash anyone can read: the code beside its address
export class PlainCodeHasher extends CodeHasher {
  hash(email: string, code: string) {
    return `${email}:${code.trim()}`;
  }
}

// what would have been sent
export class FakeMailer implements Mailer {
  readonly sent: Mail[] = [];

  async send(mail: Mail) {
    this.sent.push(mail);
  }

  // the code in the last mail to the address
  codeTo(to: string) {
    const mail = this.sent.findLast((m) => m.to === to);
    return mail && /\b\d{6}\b/.exec(mail.text)?.[0];
  }
}
