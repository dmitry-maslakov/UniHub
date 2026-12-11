import { Ban } from './ban.js';
import {
  affectsMembership,
  ALL_GROUP,
  checkSlug,
  Group,
  groupIdsOf,
  normalizeEmailDomain,
  normalizeEmailDomains,
  ReservedGroupError,
  InvalidEmailDomainError,
  type Person,
} from './groups.js';

const ana: Person = {
  email: 'ana@ftn.uns.ac.rs',
  emailVerified: true,
  verifiedEmails: [],
  ban: null,
};
const ftn = new Group('ftn', 'ftn', 'FTN', ['ftn.uns.ac.rs']);
const lab = new Group('lab', 'lab', 'Lab', []);
const now = new Date('2026-12-09T10:00:00Z');

describe('the email rule', () => {
  it('takes a verified email on one of the domains, in any case', () => {
    expect(ftn.matches(ana)).toBe(true);
    expect(ftn.matches({ ...ana, email: 'Ana@FTN.uns.ac.rs' })).toBe(true);
  });

  it('takes neither a subdomain, nor a longer name, nor another domain', () => {
    for (const email of [
      'ana@x.ftn.uns.ac.rs',
      'ana@notftn.uns.ac.rs',
      'ana@ftn.uns.ac.rs.evil.com',
      'ana@gmail.com',
      'ftn.uns.ac.rs',
    ])
      expect(ftn.matches({ ...ana, email })).toBe(false);
  });

  it('takes nobody whose email is not verified', () => {
    expect(ftn.matches({ ...ana, emailVerified: false })).toBe(false);
  });

  it('takes a verified school email as it takes the primary one', () => {
    const bo = { ...ana, email: 'bo@gmail.com' };
    expect(ftn.matches(bo)).toBe(false);
    expect(ftn.matches({ ...bo, verifiedEmails: ['bo@ftn.uns.ac.rs'] })).toBe(
      true,
    );
    // the school email counts whether or not the primary is verified
    expect(
      ftn.matches({
        ...bo,
        emailVerified: false,
        verifiedEmails: ['bo@ftn.uns.ac.rs'],
      }),
    ).toBe(true);
    expect(ftn.matches({ ...bo, verifiedEmails: ['bo@x.ftn.uns.ac.rs'] })).toBe(
      false,
    );
  });

  it('takes nobody with no domain on it', () => {
    expect(lab.matches(ana)).toBe(false);
  });
});

describe('groupIdsOf', () => {
  const groups = [ftn, lab];

  it('puts everyone in `all`, and nobody else in a group by default', () => {
    const outsider = { ...ana, email: 'bo@gmail.com' };
    expect(groupIdsOf(outsider, groups, new Set(), now)).toEqual([ALL_GROUP]);
  });

  it('adds the groups the rule takes and the ones put there by hand', () => {
    expect(groupIdsOf(ana, groups, new Set(['lab']), now)).toEqual([
      ALL_GROUP,
      'ftn',
      'lab',
    ]);
  });

  it('lists a group once when both the rule and a list have the user', () => {
    expect(groupIdsOf(ana, groups, new Set(['ftn']), now)).toEqual([
      ALL_GROUP,
      'ftn',
    ]);
  });

  it('leaves a banned user out of every group, `all` included', () => {
    const banned = { ...ana, ban: new Ban(null) };
    expect(groupIdsOf(banned, groups, new Set(['lab']), now)).toEqual([]);
  });

  it('counts a ban that has run out as none', () => {
    const lapsed = { ...ana, ban: new Ban(new Date('2026-12-01T00:00:00Z')) };
    expect(groupIdsOf(lapsed, groups, new Set(), now)).toEqual([
      ALL_GROUP,
      'ftn',
    ]);
  });
});

describe('email domains', () => {
  it('are made lower case, without the @, and once each', () => {
    expect(
      normalizeEmailDomains([' @FTN.uns.ac.rs', 'ftn.uns.ac.rs', 'uns.ac.rs']),
    ).toEqual(['ftn.uns.ac.rs', 'uns.ac.rs']);
  });

  it.each(['com', '', 'a b.com', 'ana@ftn.uns.ac.rs', '-x.com', 'x..com'])(
    'refuse %j',
    (raw) => {
      expect(() => normalizeEmailDomain(raw)).toThrow(InvalidEmailDomainError);
    },
  );
});

describe('slugs', () => {
  it('refuse `all`, which is everyone', () => {
    expect(() => checkSlug('all')).toThrow(ReservedGroupError);
    expect(checkSlug('ftn')).toBe('ftn');
  });
});

describe('what moves a membership', () => {
  it('is an email, its verification or a ban', () => {
    for (const field of ['email', 'emailVerified', 'banned', 'banExpires'])
      expect(affectsMembership({ [field]: null })).toBe(true);
  });

  it('is not a name, an image or a role', () => {
    expect(affectsMembership({ name: 'Ana', image: null, role: 'admin' })).toBe(
      false,
    );
    expect(affectsMembership({})).toBe(false);
  });
});
