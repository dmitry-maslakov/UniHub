import { vi } from 'vitest';
import { MemorySitePace } from '../site-pace.js';

// A MemorySitePace that keeps when each turn it hands out starts: what a
// SiteClient is held to. When a request reaches the site is no measure of
// the gap, as under load one comes late by however long sending it took.
export class RecordedSitePace extends MemorySitePace {
  readonly turns: number[] = [];

  override async take(host: string, gapMs: number) {
    // the clock the pace reads, read once
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    let taken: Promise<number>;
    try {
      taken = super.take(host, gapMs);
    } finally {
      clock.mockRestore();
    }
    const wait = await taken;
    this.turns.push(now + wait);
    return wait;
  }

  // the gaps between the turns, in the order they start
  gaps() {
    const sorted = [...this.turns].sort((x, y) => x - y);
    return sorted.slice(1).map((turn, i) => turn - sorted[i]);
  }
}
