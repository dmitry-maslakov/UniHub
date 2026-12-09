import { Ban } from './ban.js';
import { ADMIN_ROLE, Reader } from './reader.js';

const now = new Date('2026-11-04T12:00:00Z');
const tomorrow = new Date('2026-11-05T12:00:00Z');
const yesterday = new Date('2026-11-03T12:00:00Z');

const standing = (reader: Reader, at = now) =>
  reader.standing(['granted'], at);

describe('Reader', () => {
  it('reads the courses granted to them', () => {
    expect(standing(new Reader(['user'], null))).toEqual({
      kind: 'reader',
      courses: ['granted'],
    });
  });

  it('reads everything as an admin, among other roles too', () => {
    expect(standing(new Reader(['user', ADMIN_ROLE], null))).toEqual({
      kind: 'admin',
    });
  });

  it('reads nothing while banned, admin or not', () => {
    for (const roles of [['user'], [ADMIN_ROLE]]) {
      const banned = new Reader(roles, new Ban(tomorrow));
      expect(banned.bannedAt(now)).toBe(true);
      expect(standing(banned)).toEqual({ kind: 'banned' });
      expect(standing(banned, tomorrow).kind).not.toBe('banned');
    }
    expect(standing(new Reader([ADMIN_ROLE], new Ban(null)))).toEqual({
      kind: 'banned',
    });
  });

  it('is an admin by the role, and no more while banned', () => {
    expect(new Reader(['user', ADMIN_ROLE], null).adminAt(now)).toBe(true);
    expect(new Reader(['user'], null).adminAt(now)).toBe(false);
    const banned = new Reader([ADMIN_ROLE], new Ban(tomorrow));
    expect(banned.adminAt(now)).toBe(false);
    expect(banned.adminAt(tomorrow)).toBe(true);
  });

  it('reads again once a ban is over', () => {
    const was = new Reader(['user'], new Ban(yesterday));
    expect(was.bannedAt(now)).toBe(false);
    expect(standing(was).kind).toBe('reader');
  });
});
