import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionSnapshot } from '../../domain/session/session.ts';
import { RingBufferLogSink, SinkLogger } from '../../kernel/logging/logger.ts';
import { ManualClock } from '../../kernel/time/clock.ts';
import { JsonFileSessionStore } from '../../platform/node/session-store.ts';
import { shutDown } from '../shutdown.ts';

vi.mock('electron', () => ({ app: { relaunch: () => undefined } }));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A session with a window for each address. */
const sessionOf = (...urls: string[]): SessionSnapshot => ({
  version: 1,
  windows: urls.map((url) => ({ tabs: [{ url, title: url }], active: 0 })),
});

describe('shutDown', () => {
  it('keeps the session of the quit while the browser waits for the installation of an update', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shutdown-'));
    dirs.push(dir);
    const file = join(dir, 'session.json');
    const clock = new ManualClock();
    const sessions = new JsonFileSessionStore(file, clock);
    const both = sessionOf('https://a.example/', 'https://b.example/');
    await shutDown({
      logger: new SinkLogger(new RingBufferLogSink(10), clock, { scope: 'test' }),
      clock,
      settings: { flush: () => Promise.resolve() },
      sessions,
      windows: {
        snapshot: () => both,
        // The windows close one at a time, and the browser keeps those that are still open,
        // which is the last one alone once the other has closed.
        dispose: () => sessions.schedule(sessionOf('https://b.example/')),
      },
      web: [],
      data: { dispose: () => undefined, settled: () => Promise.resolve() },
      downloads: undefined,
      updates: {
        // On macOS, Squirrel takes the update only seconds after the windows closed, and a
        // window may open meanwhile, as from the Dock.
        installOnExit: async () => {
          sessions.schedule(sessionOf('https://c.example/'));
          clock.advance(30_000);
          // Once the store has flushed, every write that it started has ended.
          await sessions.flush();
          return true;
        },
        dispose: () => undefined,
      },
    });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(both);
  });

  it('waits for the data service only once the downloads on their way into the list were sent', async () => {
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
        dispose: () => undefined,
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
