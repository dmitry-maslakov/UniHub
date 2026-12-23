import { endOf, MemorySitePace, turnOf } from './site-pace.js';

describe('the turns at a site', () => {
  it('start now when none is due, and put the next a gap past it', () => {
    expect(turnOf(0, 1_000, 400)).toEqual({ wait: 0, next: 1_400 });
    expect(turnOf(900, 1_000, 400)).toEqual({ wait: 0, next: 1_400 });
  });

  it('start at the next when it is later, whoever took the one before', () => {
    expect(turnOf(1_400, 1_000, 400)).toEqual({ wait: 400, next: 1_800 });
  });

  it('come a gap past the end of a request, never sooner than taken', () => {
    expect(endOf(1_400, 1_300, 400)).toBe(1_700);
    expect(endOf(2_200, 1_300, 400)).toBe(2_200);
  });
});

describe('MemorySitePace', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(10_000);
  });
  afterEach(() => vi.useRealTimers());

  it('hands the turns at a host out a gap apart, each host its own', async () => {
    const pace = new MemorySitePace();
    const waits = [
      await pace.take('a.example.edu', 1_000),
      await pace.take('a.example.edu', 1_000),
      await pace.take('a.example.edu', 4_000),
      await pace.take('a.example.edu', 1_000),
    ];
    expect(waits).toEqual([0, 1_000, 2_000, 6_000]);
    expect(await pace.take('b.example.edu', 1_000)).toBe(0);
  });

  it('waits a gap past the end of a slow request', async () => {
    const pace = new MemorySitePace();
    expect(await pace.take('a.example.edu', 1_000)).toBe(0);
    vi.setSystemTime(13_000);
    await pace.ended('a.example.edu', 1_000);
    expect(await pace.take('a.example.edu', 1_000)).toBe(1_000);
  });

  it('leaves a host alone once its gap has passed', async () => {
    const pace = new MemorySitePace();
    await pace.take('a.example.edu', 1_000);
    await pace.ended('a.example.edu', 1_000);
    vi.setSystemTime(12_000);
    expect(await pace.take('a.example.edu', 1_000)).toBe(0);
  });
});
