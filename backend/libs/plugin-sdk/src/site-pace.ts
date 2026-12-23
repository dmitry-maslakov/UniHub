// The pace of the requests to one site, whoever makes them: the runs of
// every connection that reads it, in every process, take turns at its host.
// A turn starts at least a gap after the turn before it and after the end of
// the last request that ended; turns are handed out ahead to the runs that
// wait, so their requests start a gap apart, though on a slow site one may
// start before another run's has ended (README, Website). A SiteClient waits
// for its turn; each caller names its own gap, the larger of its delay and
// the site's Crawl-delay once it has read robots.txt.
//
// Provided by the hub, shared through Redis; inject it in a plugin and give
// it to the SiteClients it makes. A client given none paces only itself.
export abstract class SitePace {
  // Takes the next turn at `host`: `gapMs` after the turn taken before it,
  // or now. Answers how long from now it is, in ms, for the caller to wait.
  abstract take(host: string, gapMs: number): Promise<number>;
  // A request to `host` has ended: no turn is sooner than `gapMs` from now.
  abstract ended(host: string, gapMs: number): Promise<void>;
}

// The rule both sides of a turn keep: `next` is when the host's next turn
// may start at the earliest (0 for none), `now` the clock's time. A turn
// starts at `now` or `next`, whichever is later, and moves `next` a gap past
// it; the end of a request moves it a gap past the end, never back.
export const turnOf = (next: number, now: number, gapMs: number) => {
  const at = Math.max(now, next);
  return { wait: at - now, next: at + gapMs };
};
export const endOf = (next: number, now: number, gapMs: number) =>
  Math.max(next, now + gapMs);

// The pace in one process's memory, for a client given none: its own
// requests alone
export class MemorySitePace extends SitePace {
  private readonly next = new Map<string, number>();

  take(host: string, gapMs: number) {
    const turn = turnOf(this.next.get(host) ?? 0, Date.now(), gapMs);
    this.next.set(host, turn.next);
    return Promise.resolve(turn.wait);
  }

  ended(host: string, gapMs: number) {
    this.next.set(host, endOf(this.next.get(host) ?? 0, Date.now(), gapMs));
    return Promise.resolve();
  }
}
