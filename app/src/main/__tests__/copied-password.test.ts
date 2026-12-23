import type { Session } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RingBufferLogSink, SinkLogger } from '../../kernel/logging/logger.ts';
import { ManualClock } from '../../kernel/time/clock.ts';
import { copyPassword, forgetCopiedPassword } from '../copied-password.ts';
import { shutDown } from '../shutdown.ts';

const clipboard = vi.hoisted(() => ({ text: '' }));
vi.mock('electron', () => ({
  clipboard: {
    readText: () => Promise.resolve(clipboard.text),
    writeText: (text: string) => {
      clipboard.text = text;
      return Promise.resolve();
    },
    clear: () => {
      clipboard.text = '';
    },
  },
}));

/** Quits the browser with fakes of what it keeps and closes. */
async function quit(): Promise<void> {
  const clock = new ManualClock();
  await shutDown({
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
    data: { dispose: () => undefined, settled: () => Promise.resolve() },
    updates: undefined,
  } as unknown as Parameters<typeof shutDown>[0]);
}

afterEach(async () => {
  vi.useRealTimers();
  await forgetCopiedPassword();
  clipboard.text = '';
});

describe('a copied password', () => {
  it('leaves the clipboard after a minute', async () => {
    vi.useFakeTimers();
    await copyPassword('secret');
    await vi.advanceTimersByTimeAsync(59_999);
    expect(clipboard.text).toBe('secret');
    await vi.advanceTimersByTimeAsync(1);
    expect(clipboard.text).toBe('');
  });

  it('leaves the clipboard when the browser quits within the minute', async () => {
    await copyPassword('secret');
    await quit();
    expect(clipboard.text).toBe('');
  });

  it('leaves what was copied since on the clipboard', async () => {
    vi.useFakeTimers();
    await copyPassword('secret');
    clipboard.text = 'copied since';
    await quit();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(clipboard.text).toBe('copied since');
  });
});
