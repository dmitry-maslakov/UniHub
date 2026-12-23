import { fit, stateOf, type State } from './website.state.js';

describe('the website state', () => {
  it('counts a shape it does not know as none', () => {
    expect(stateOf({ v: 2, pages: 'nope' })).toEqual({ v: 1, pages: {} });
    expect(stateOf(null)).toEqual({ v: 1, pages: {} });
  });

  it('keeps a state it knows', () => {
    const state: State = {
      v: 1,
      pages: { '/p/a': { m: '2026-01-01', d: 20_000, k: true } },
    };
    expect(stateOf(structuredClone(state))).toEqual(state);
  });

  it('forgets the pages read longest ago until it fits', () => {
    const pages: State['pages'] = {};
    for (let i = 0; i < 100; i++) pages[`/p/${i}`] = { m: null, d: 1000 + i };
    const state: State = { v: 1, pages };
    const whole = Buffer.byteLength(JSON.stringify(state));

    const dropped = fit(state, whole - 300);

    expect(dropped).toBeGreaterThan(0);
    expect(Buffer.byteLength(JSON.stringify(state))).toBeLessThanOrEqual(
      whole - 300,
    );
    expect(Object.keys(state.pages)).not.toContain('/p/0');
    expect(Object.keys(state.pages)).toContain('/p/99');
  });

  it('drops nothing from a state that fits', () => {
    const state: State = { v: 1, pages: { '/p/a': { m: null, d: 1 } } };
    expect(fit(state)).toBe(0);
    expect(Object.keys(state.pages)).toEqual(['/p/a']);
  });
});
