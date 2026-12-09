import { builtin, personal } from './connectors.fixtures.js';
import { Connection, type Configured } from './connection.js';
import { userOwner } from './owner.js';

const configured = (over: Partial<Configured> = {}): Configured => ({
  label: 'Canvas',
  settings: { site: 'https://canvas.example.edu' },
  secrets: { token: 't' },
  identity: '4242',
  expiresAt: null,
  ...over,
});
const NOW = new Date('2026-12-09T10:00:00Z');
const canvas = (over: Partial<Configured> = {}) =>
  Connection.create(
    builtin('canvas'),
    'token',
    userOwner('ana'),
    configured(over),
    NOW,
  );

describe('Connection', () => {
  it("is active and in its connector's space, or one of its own", () => {
    expect(canvas().snapshot).toMatchObject({
      status: 'active',
      space: 'canvas',
      epoch: 0,
    });
    const own = Connection.create(
      personal('mine', 'ana'),
      'mine',
      userOwner('ana'),
      configured(),
      NOW,
    );
    expect(own.snapshot.space).toBe('p:' + own.id);
  });

  it('reads again once configured again, its epoch up', () => {
    const c = canvas();
    c.reject();
    expect(c.snapshot).toMatchObject({ status: 'rejected', epoch: 1 });
    expect(c.readableAt(NOW)).toBe(false);
    c.reject();
    expect(c.snapshot.epoch).toBe(1);
    c.reconfigure(configured({ label: 'Mine' }));
    expect(c.snapshot).toMatchObject({
      status: 'active',
      epoch: 2,
      label: 'Mine',
    });
    expect(c.readableAt(NOW)).toBe(true);
  });

  it('is read through no longer past the expiry the source told', () => {
    const c = canvas({ expiresAt: NOW });
    expect(c.readableAt(new Date(NOW.getTime() - 1))).toBe(true);
    expect(c.readableAt(NOW)).toBe(false);
  });

  it('tells another account of the source from its own', () => {
    const c = canvas();
    expect(c.isOtherAccount(configured())).toBe(false);
    expect(c.isOtherAccount(configured({ identity: null }))).toBe(false);
    expect(c.isOtherAccount(configured({ identity: '5151' }))).toBe(true);
  });
});
