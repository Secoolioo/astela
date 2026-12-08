import type { Session } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { RingBufferLogSink, SinkLogger } from '../../kernel/logging/logger.ts';
import { ManualClock } from '../../kernel/time/clock.ts';

vi.mock('electron', () => ({ app: { relaunch: () => undefined } }));

describe('shutDown', () => {
  it('waits for the data service only once the downloads on their way into the list were sent', async () => {
    const { shutDown } = await import('../shutdown.ts');
    const order: string[] = [];
    let sent: (() => void) | undefined;
    const clock = new ManualClock();
    const quit = shutDown({
      logger: new SinkLogger(new RingBufferLogSink(), clock, { scope: 'test' }),
      clock,
      settings: { flush: () => Promise.resolve() },
      sessions: {
        schedule: () => undefined,
        flush: () => Promise.resolve(),
        markClean: () => Promise.resolve(),
      },
      windows: { snapshot: () => ({ windows: [] }), dispose: () => undefined },
      web: [] as Session[],
      data: {
        settled: () => (order.push('data settled'), Promise.resolve()),
        dispose: () => order.push('data stopped'),
      },
      downloads: {
        settled: () =>
          new Promise<void>((done) => {
            sent = () => (order.push('downloads sent'), done());
          }),
      },
      updates: undefined,
    } as unknown as Parameters<typeof shutDown>[0]);
    await vi.waitFor(() => expect(order).toEqual([]));
    sent?.();
    await quit;
    expect(order).toEqual(['downloads sent', 'data settled', 'data stopped']);
  });
});
