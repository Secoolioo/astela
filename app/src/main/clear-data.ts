import type { Session } from 'electron';
import type { PasswordsKept } from '../shared/ipc/settings-contracts.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';

/** The length of each time range of clearing, in milliseconds; `all` has none. */
const ranges = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 28 * 24 * 60 * 60 * 1000,
  all: 0,
} as const;

/** What to clear, and since when. */
export interface ClearRequest {
  readonly range: keyof typeof ranges;
  readonly history: boolean;
  readonly cookies: boolean;
  readonly cache: boolean;
  /** Whether to clear the saved passwords that were saved or changed in the time range. */
  readonly passwords?: boolean | undefined;
}

/**
 * Clears browsing data of regular windows: the history of the time range, and all cookies,
 * storage and the cache of web pages, which Chromium clears only as a whole, in every workspace.
 * Sign-ins with HTTP authentication go with the cookies, as they would keep a site signed in.
 * @param request - What to clear, and since when.
 * @param data - The data service, which keeps the history.
 * @param web - The sessions of web pages: the shared one, and one for each workspace that keeps
 *   its cookies and sign-ins apart.
 * @param now - The current time in milliseconds since 1970.
 * @param vault - The vault of passwords, which the time range applies to, as to the history.
 * @returns Why the saved passwords were kept, when they were to be cleared and were not.
 */
export async function clearBrowsingData(
  request: ClearRequest,
  data: Pick<DataClient, 'call'>,
  web: readonly Session[],
  now: number,
  vault?: { clearSince(since: number): Promise<PasswordsKept | undefined> },
): Promise<PasswordsKept | undefined> {
  const length = ranges[request.range];
  const since = length === 0 ? 0 : now - length;
  if (request.history) await data.call('clearHistorySince', since);
  for (const session of web) {
    if (request.cookies) {
      await session.clearStorageData({
        storages: [
          'cookies',
          'filesystem',
          'indexdb',
          'localstorage',
          'shadercache',
          'serviceworkers',
          'cachestorage',
        ],
      });
      await session.clearAuthCache();
      await session.cookies.flushStore();
    }
    if (request.cache) await session.clearCache();
  }
  // The saved passwords come last: a time range needs their key store, and one that does not
  // open them now must not keep cookies and the cache from being cleared.
  return request.passwords === true ? vault?.clearSince(since) : undefined;
}
