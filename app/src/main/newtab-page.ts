import type { WebContents } from 'electron';
import type { SettingsService } from '../domain/settings/settings-service.ts';
import type { WindowManager } from '../platform/electron/browser-window.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import type { IpcRouter } from '../platform/electron/ipc-router.ts';
import { inOrder } from '../shared/in-order.ts';
import {
  GetNewTabState,
  NavigateFromNewTab,
  NewTabChanged,
  type NewTabState,
} from '../shared/ipc/newtab-contracts.ts';
import { engineForSearchUrl, type CustomSearchEngine } from '../shared/search-engines.ts';
import {
  NewTabBackgroundSetting,
  NewTabClockSetting,
  NewTabMostVisitedSetting,
  NewTabSearchSetting,
  NewTabTilesSetting,
} from './core-settings.ts';

/** What the new tab page needs from the composition root. */
export interface NewTabPageDependencies {
  readonly router: IpcRouter;
  readonly windows: WindowManager;
  readonly settings: SettingsService;
  /** The data service, which knows the sites visited most. */
  readonly data: Pick<DataClient, 'call'>;
  /** The search URL template, once the settings have loaded. */
  readonly searchTemplate: () => Promise<string>;
  /** The search engines that people added, once the settings have loaded. */
  readonly searchShortcuts: () => Promise<{ readonly engines: readonly CustomSearchEngine[] }>;
  /** The address that the text of the search field leads to, if any. */
  readonly target: (input: string) => Promise<string | undefined>;
}

/**
 * Handles the requests of the new tab page: what it shows, and the text of its search field.
 * This module loads with the first request of a new tab page, or the first change of what one
 * shows, with the contracts of the page and the names of the built-in engines, so it adds
 * nothing to the start of the browser.
 * @param deps - The windows, the settings, the history and the searches of the composition root.
 */
export function connectNewTabPage(deps: NewTabPageDependencies): void {
  const { router, windows } = deps;
  router.handle(GetNewTabState, (_request, { sender }) => newTabStateOf(sender, deps));
  router.handle(NavigateFromNewTab, async ({ input }, { sender }) => {
    const window = windows.forTab(sender);
    const tabId = window?.tabIdOf(sender);
    const url = await deps.target(input);
    if (window !== undefined && tabId !== undefined && url !== undefined) {
      window.tabs.navigate(tabId, url);
    }
    return null;
  });
}

// Each new tab page gets its states in the order of the changes, so that a state that waited
// for the history never replaces a newer one that did not.
const queue = inOrder();

/**
 * Sends a new tab page what it shows after a change of the settings, once the states asked for
 * before it have come.
 * @param contents - The new tab page.
 * @param deps - The windows, the settings, the history and the searches of the composition root.
 */
export function sendNewTabState(contents: WebContents, deps: NewTabPageDependencies): void {
  void newTabStateOf(contents, deps).then((state) => {
    if (!contents.isDestroyed()) deps.router.publish(NewTabChanged, contents, state);
  });
}

/**
 * What a new tab page shows, once the states asked for before it have come.
 * @param contents - The new tab page.
 * @param deps - The windows, the settings, the history and the searches of the composition root.
 */
function newTabStateOf(contents: WebContents, deps: NewTabPageDependencies): Promise<NewTabState> {
  return queue(contents, () =>
    newTabState(deps.windows.forTab(contents)?.isPrivate ?? false, deps),
  );
}

/**
 * What the new tab page shows besides the search engine, as the settings say. A private
 * window shows no sites from the history.
 * @param privateWindow - Whether the page shows in a private window.
 * @param deps - The settings, the history and the searches of the composition root.
 */
async function newTabState(
  privateWindow: boolean,
  deps: NewTabPageDependencies,
): Promise<NewTabState> {
  const { settings } = deps;
  const template = await deps.searchTemplate();
  const custom = (await deps.searchShortcuts()).engines.find((engine) => engine.url === template);
  const tiles = settings.get(NewTabTilesSetting);
  const mostVisited =
    settings.get(NewTabMostVisitedSetting) && !privateWindow
      ? (await deps.data.call('topSites', 24).catch(() => []))
          .filter(
            (site) =>
              /^https?:\/\/\S+$/i.test(site.url) &&
              site.url.length <= 8192 &&
              !tiles.some((tile) => tile.url === site.url),
          )
          .slice(0, 8)
          .map((site) => ({ title: site.title.slice(0, 64), url: site.url }))
      : [];
  return {
    engine: engineForSearchUrl(template)?.name ?? custom?.name ?? null,
    search: settings.get(NewTabSearchSetting),
    clock: settings.get(NewTabClockSetting),
    tiles,
    mostVisited,
    background: settings.get(NewTabBackgroundSetting),
  };
}
