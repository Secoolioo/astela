import type { Session, WebContents } from 'electron';
import { describe, expect, it } from 'vitest';
import type { SettingsService } from '../../domain/settings/settings-service.ts';
import type { DataClient } from '../../platform/electron/data-service-client.ts';
import type { IpcContext, IpcRouter } from '../../platform/electron/ipc-router.ts';
import { toDisposable } from '../../shared/disposable.ts';
import { ClearBrowsingData } from '../../shared/ipc/settings-contracts.ts';
import { clearBrowsingData } from '../clear-data.ts';
import { connectSettingsPage } from '../settings-page.ts';

/** A session that records what was cleared in it, with its name after the first one's. */
function sessionOf(cleared: unknown[][], name = ''): Session {
  const named = (what: string): string => (name === '' ? what : `${what} ${name}`);
  return {
    clearStorageData: (options: unknown) => {
      cleared.push([named('storage'), options]);
      return Promise.resolve();
    },
    clearCache: () => {
      cleared.push([named('cache')]);
      return Promise.resolve();
    },
    clearAuthCache: () => {
      cleared.push([named('sign-ins')]);
      return Promise.resolve();
    },
    cookies: { flushStore: () => Promise.resolve() },
  } as unknown as Session;
}

/** A data service and a session that record what was cleared. */
function fakes(): { data: DataClient; web: Session[]; cleared: unknown[][] } {
  const cleared: unknown[][] = [];
  const data = {
    call: (method: string, ...params: unknown[]) => {
      cleared.push([method, ...params]);
      return Promise.resolve();
    },
  } as unknown as DataClient;
  return { data, web: [sessionOf(cleared)], cleared };
}

describe('clearBrowsingData', () => {
  it('clears the history of the time range, and all cookies, site data, sign-ins and the cache', async () => {
    const { data, web, cleared } = fakes();
    const now = 100_000_000;
    await clearBrowsingData(
      { range: 'day', history: true, cookies: true, cache: true },
      data,
      web,
      now,
    );
    expect(cleared).toEqual([
      ['clearHistorySince', now - 24 * 60 * 60 * 1000],
      [
        'storage',
        {
          storages: expect.arrayContaining([
            'cookies',
            'localstorage',
            'indexdb',
            'serviceworkers',
          ]),
        },
      ],
      ['sign-ins'],
      ['cache'],
    ]);
  });

  it('clears the whole history and only the kinds of data that were chosen', async () => {
    const all = fakes();
    await clearBrowsingData(
      { range: 'all', history: true, cookies: false, cache: false },
      all.data,
      all.web,
      5,
    );
    expect(all.cleared).toEqual([['clearHistorySince', 0]]);
    const cache = fakes();
    await clearBrowsingData(
      { range: 'hour', history: false, cookies: false, cache: true },
      cache.data,
      cache.web,
      5,
    );
    expect(cache.cleared).toEqual([['cache']]);
  });

  it('clears the cookies, site data, sign-ins and the cache of every session it is given, such as those of workspaces', async () => {
    const { data, cleared } = fakes();
    const web = [sessionOf(cleared, 'shared'), sessionOf(cleared, 'bank')];
    await clearBrowsingData(
      { range: 'all', history: false, cookies: true, cache: true },
      data,
      web,
      5,
    );
    expect(cleared.map(([what]) => what)).toEqual([
      'storage shared',
      'sign-ins shared',
      'cache shared',
      'storage bank',
      'sign-ins bank',
      'cache bank',
    ]);
  });

  it('clears the saved passwords of the time range only when asked to', async () => {
    const { data, web, cleared } = fakes();
    const now = 100_000_000;
    const vault = {
      clearSince: (since: number) => {
        cleared.push(['passwords', since]);
        return Promise.resolve(undefined);
      },
    };
    const base = { history: false, cookies: false, cache: false } as const;
    await clearBrowsingData({ ...base, range: 'day' }, data, web, now, vault);
    expect(cleared).toEqual([]);
    await clearBrowsingData({ ...base, range: 'day', passwords: true }, data, web, now, vault);
    await clearBrowsingData({ ...base, range: 'all', passwords: true }, data, web, now, vault);
    expect(cleared).toEqual([
      ['passwords', now - 24 * 60 * 60 * 1000],
      ['passwords', 0],
    ]);
  });

  it('clears cookies, site data and the cache before the saved passwords, and says why these were kept', async () => {
    const { data, web, cleared } = fakes();
    const vault = {
      clearSince: (since: number) => {
        cleared.push(['passwords', since]);
        return Promise.resolve('unreadable' as const);
      },
    };
    const kept = await clearBrowsingData(
      { range: 'hour', history: true, cookies: true, cache: true, passwords: true },
      data,
      web,
      100_000_000,
      vault,
    );
    expect(kept).toBe('unreadable');
    expect(cleared.map(([what]) => what)).toEqual([
      'clearHistorySince',
      'storage',
      'sign-ins',
      'cache',
      'passwords',
    ]);
  });

  it('has cleared cookies, site data and the cache when the saved passwords fail', async () => {
    const { data, web, cleared } = fakes();
    const vault = { clearSince: () => Promise.reject(new Error('The vault failed')) };
    await expect(
      clearBrowsingData(
        { range: 'all', history: false, cookies: true, cache: true, passwords: true },
        data,
        web,
        5,
        vault,
      ),
    ).rejects.toThrow('The vault failed');
    expect(cleared.map(([what]) => what)).toEqual(['storage', 'sign-ins', 'cache']);
  });
});

describe('the request of the settings page to clear browsing data', () => {
  it('forgets the back and forward lists of the tabs with the whole history, also when the saved passwords fail', async () => {
    const { data, web, cleared } = fakes();
    let clear: ((request: unknown, context: IpcContext) => Promise<unknown>) | undefined;
    const router = {
      handle: (
        contract: { readonly channel: string },
        handler: (request: unknown, context: IpcContext) => Promise<unknown>,
      ) => {
        if (contract.channel === ClearBrowsingData.channel) clear = handler;
        return toDisposable(() => undefined);
      },
    } as unknown as IpcRouter;
    const quiet = { onDidChange: () => toDisposable(() => undefined) };
    connectSettingsPage(
      router,
      quiet as unknown as SettingsService,
      { ...quiet, statuses: () => [] },
      [],
      {} as Session,
      new Map(),
      {
        data,
        web: () => web,
        forgetTabHistories: () => {
          cleared.push(['tab histories']);
          return Promise.resolve();
        },
        // A vault.db that the data service cannot open fails with a plain error.
        passwords: { clearSince: () => Promise.reject(new Error('The vault has a newer schema')) },
      },
      { table: () => new Map(), overrides: () => ({}), record: () => Promise.resolve(undefined) },
      '',
    );
    const sender = { getURL: () => 'app://settings/' } as unknown as WebContents;
    await expect(
      clear?.(
        { range: 'all', history: true, cookies: true, cache: true, passwords: true },
        { sender },
      ),
    ).rejects.toThrow('The vault has a newer schema');
    expect(cleared.map(([what]) => what)).toEqual([
      'clearHistorySince',
      'storage',
      'sign-ins',
      'cache',
      'tab histories',
    ]);
  });
});
