import { builtin, perUser } from './connectors.fixtures.js';
import {
  checkOwner,
  kindOf,
  kindsFor,
  ownersOf,
  spaceOf,
} from './connector.js';
import { NoSuchKindError, OwnerNotAllowedError } from './errors.js';
import { groupOwner, userOwner } from './owner.js';

const canvas = builtin('canvas');

describe('owners of a kind', () => {
  it('are a person when the manifest names none', () => {
    expect(ownersOf(kindOf(canvas, 'token'))).toEqual(['user']);
    expect(ownersOf(kindOf(canvas, 'wiki'))).toEqual(['group']);
  });

  it('are of no kind the manifest leaves out', () => {
    expect(() => kindOf(canvas, 'oauth')).toThrow(NoSuchKindError);
    expect(() => kindOf({ ...canvas, manifest: null }, 'token')).toThrow(
      NoSuchKindError,
    );
  });

  it('are those the kind names, user or group', () => {
    const token = kindOf(canvas, 'token');
    const wiki = kindOf(canvas, 'wiki');
    expect(() => checkOwner(canvas, token, userOwner('ana'))).not.toThrow();
    expect(() => checkOwner(canvas, token, groupOwner('ftn'))).toThrow(
      OwnerNotAllowedError,
    );
    expect(() => checkOwner(canvas, wiki, userOwner('ana'))).toThrow(
      OwnerNotAllowedError,
    );
    expect(() => checkOwner(canvas, wiki, groupOwner('ftn'))).not.toThrow();
  });
});

describe('a perUser connector', () => {
  const drop = perUser('drop');

  it("is any user's to connect for themselves, never a group's", () => {
    const kind = kindOf(drop, 'repos');
    expect(() => checkOwner(drop, kind, userOwner('ana'))).not.toThrow();
    expect(() => checkOwner(drop, kind, userOwner('bob'))).not.toThrow();
    expect(() =>
      checkOwner(drop, kindOf(drop, 'wiki'), groupOwner('all')),
    ).toThrow(OwnerNotAllowedError);
    expect(kindsFor(drop, 'group')).toEqual([]);
    expect(kindsFor(canvas, 'group').map((k) => k.id)).toEqual(['wiki']);
  });

  it("has a space of each connection's own, a trusted one one for all", () => {
    expect(spaceOf(drop, 'c1')).toBe('p:c1');
    expect(spaceOf(builtin('canvas'), 'c1')).toBe('canvas');
  });
});
