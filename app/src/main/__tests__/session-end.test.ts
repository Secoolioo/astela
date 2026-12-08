import type { Session } from 'electron';
import { describe, expect, it } from 'vitest';
import type { Logger } from '../../kernel/logging/logger.ts';
import { saveForSessionEnd } from '../shutdown.ts';

describe('saveForSessionEnd', () => {
  it('writes what the browser keeps as Windows asks to end its session, which may not end', () => {
    const calls: string[] = [];
    const call = (name: string) => (): Promise<void> => {
      calls.push(name);
      return Promise.resolve();
    };
    const web = {
      isPersistent: () => true,
      flushStorageData: () => calls.push('storage'),
      cookies: { flushStore: call('cookies') },
    } as unknown as Session;
    saveForSessionEnd({
      logger: { debug: () => undefined } as unknown as Logger,
      settings: { flush: call('settings') },
      sessions: { schedule: () => calls.push('schedule'), flush: call('session') },
      windows: { snapshot: () => ({ version: 1, windows: [{ tabs: [], active: 0 }] }) },
      web: [web],
    });
    // The session stays marked as running: people may still cancel the end of the session.
    expect(calls).toEqual(['settings', 'schedule', 'storage', 'cookies', 'session']);
  });
});
