import { session, type Session, type WebContents } from 'electron';
import type { ShortcutOverrides, WindowCommand } from '../shared/shortcuts.ts';
import type { SettingDefinition } from '../domain/settings/setting.ts';
import type { SettingsService } from '../domain/settings/settings-service.ts';
import type { PolicyService } from '../domain/policy/policy-service.ts';
import { DefaultBrowserSettingEnabled } from '../domain/default-browser/default-browser-policy.ts';
import { canBeDefaultBrowser } from '../domain/default-browser/default-browser.ts';
import { ImportEnabled } from '../domain/import/import.ts';
import type { InstallType } from '../domain/updates/update-service.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import type { WindowManager } from '../platform/electron/browser-window.ts';
import type { IpcRouter } from '../platform/electron/ipc-router.ts';
import { GetBlockerStatus } from '../shared/ipc/blocker-contracts.ts';
import type { WebRequests } from './web-requests.ts';
import type { Bookmarks } from './bookmarks.ts';
import { connectBookmarksPage } from './bookmarks-page.ts';
import { connectBrowserImport } from './browser-import.ts';
import { connectDefaultBrowser } from './default-browser.ts';
import { connectHistoryPage } from './history-page.ts';
import { connectSettingsPage } from './settings-page.ts';
import { connectSetupGuide } from './setup-guide.ts';
import { ContentBlockerSetting, WorkspacesSetting } from './core-settings.ts';
import { workspacePartition } from '../shared/workspaces.ts';

/** What the browser's own pages need from the browser process. */
export interface PageDependencies {
  readonly router: IpcRouter;
  readonly settings: SettingsService;
  /** The policies, whose values that do not apply the settings page shows. */
  readonly policies: PolicyService;
  /** All settings; those with `ui` metadata appear on the settings page. */
  readonly definitions: readonly SettingDefinition<unknown>[];
  /** Session of the browser's own views, whose pages receive changes. */
  readonly internal: Session;
  readonly data: DataClient;
  readonly bookmarks: Bookmarks;
  readonly windows: WindowManager;
  /** How the browser was installed, which decides whether it can become the default browser. */
  readonly installType: InstallType;
  /** The values, as JSON, that the settings which need a restart had when the browser started. */
  readonly startValues: ReadonlyMap<string, string>;
  /** The partition of the web pages of regular windows that no workspace keeps apart. */
  readonly webPartition: string;
  /** The code for the requests of web pages, with the content blocker, which it loads. */
  readonly web: () => Promise<WebRequests>;
  /** The code for the requests of web pages once it has loaded, or `undefined` before. */
  readonly loadedWeb: () => WebRequests | undefined;
  /**
   * Forgets the back and forward history of the tabs, of the session and of its backup, as
   * when the whole history is cleared.
   */
  readonly forgetTabHistories: () => Promise<void>;
  /** The folder in the profile of the background image of the new tab page. */
  readonly newTabFolder: string;
  /** The shortcuts of the windows, and a way to wait for a key press of a page. */
  readonly shortcuts: {
    /** The shortcuts of the windows, by key press. */
    readonly table: () => ReadonlyMap<string, WindowCommand>;
    /** The shortcuts that people chose, by command. */
    readonly overrides: () => ShortcutOverrides;
    /** Waits for the next key press of a page, as a shortcut. */
    readonly record: (contents: WebContents) => Promise<string | undefined>;
  };
}

/**
 * Connects the browser's own pages other than the new tab page: settings, setup guide,
 * history, bookmarks, the import and the default browser setting. The browser loads this
 * module with the first of these pages, before the page itself, so the start does not.
 * @param dependencies - What the pages need.
 */
export function connectPages(dependencies: PageDependencies): void {
  const { router, data, bookmarks, windows } = dependencies;
  connectSettingsPage(
    router,
    dependencies.settings,
    dependencies.policies,
    dependencies.definitions,
    dependencies.internal,
    dependencies.startValues,
    {
      data,
      // Clearing browsing data clears every workspace: the shared partition, and each one that
      // a workspace keeps apart, also when no page of it loaded in this run.
      web: () =>
        [
          ...new Set([
            dependencies.webPartition,
            ...dependencies.settings
              .get(WorkspacesSetting)
              .map(({ id }) =>
                workspacePartition(
                  dependencies.settings.get(WorkspacesSetting),
                  id,
                  dependencies.webPartition,
                ),
              ),
          ]),
        ].map((partition) => session.fromPartition(partition)),
      forgetTabHistories: dependencies.forgetTabHistories,
    },
    dependencies.shortcuts,
    dependencies.newTabFolder,
  );
  connectHistoryPage(router, data, windows, dependencies.forgetTabHistories);
  connectBookmarksPage(router, data, bookmarks, windows);
  // Policies may turn off the import from other browsers and making the browser the default.
  connectBrowserImport(
    router,
    data,
    bookmarks,
    windows,
    () => dependencies.policies.mandatoryValue(ImportEnabled) !== false,
  );
  connectDefaultBrowser(
    router,
    () => dependencies.policies.mandatoryValue(DefaultBrowserSettingEnabled) !== false,
    canBeDefaultBrowser(dependencies.installType),
  );
  connectSetupGuide(router, windows);
  connectBlockerStatus(dependencies);
}

/**
 * Tells the settings page whether the content blocker works. Asking loads the filter data,
 * and the code that works with it first.
 * @param dependencies - What the pages need.
 */
function connectBlockerStatus(dependencies: PageDependencies): void {
  const { router, settings } = dependencies;
  router.handle(GetBlockerStatus, async () => {
    if (!settings.get(ContentBlockerSetting)) {
      return { status: dependencies.loadedWeb()?.blocker.status ?? 'idle' };
    }
    const loaded = await dependencies.web().catch(() => undefined);
    await loaded?.blocker.load();
    return { status: loaded?.blocker.status ?? 'failed' };
  });
}
