import { clipboard, Menu, type MenuItemConstructorOptions, type WebContents } from 'electron';
import { uiLocale } from './ui-language.ts';
import type { Logger } from '../kernel/logging/logger.ts';
import {
  buildContextMenu,
  type ContextMenuAction,
  type ContextMenuEntry,
} from '../domain/context-menu/context-menu.ts';
import { mayOpenInNewTab } from '../domain/navigation/new-tab.ts';
import type { ContextMenuRequest } from '../platform/electron/browser-window.ts';
import { openForPopup } from '../platform/electron/popup-windows.ts';
import { contextMenuLabels } from './context-menu-labels.ts';
import { saveAs } from './save-as.ts';

/** What the context menu needs from the composition root. */
export interface ContextMenuDependencies {
  /** The search URL template, once the settings have loaded. */
  readonly searchTemplate: () => Promise<string>;
  /**
   * Opens a URL from a page in a new tab next to it: the path and the guard of every tab
   * that a page opens.
   */
  readonly openTab: (url: string, opener: WebContents, activate: boolean) => void;
  /** Whether the developer tools may open, which the policies decide. */
  readonly developerTools: () => boolean;
  /** Whether a view shows one of the browser's own pages, which never get the developer tools. */
  readonly isInternal: (contents: Electron.WebContents) => boolean;
  /** Whether picture in picture is on, which a setting or a policy can turn off. */
  readonly pictureInPictureEnabled: () => boolean;
  /**
   * Shows the video that the menu was opened for in picture in picture, or ends picture in
   * picture, once its code has loaded.
   */
  readonly pictureInPicture: (request: ContextMenuRequest, enter: boolean) => void;
  readonly logger: Logger;
}

/**
 * Shows the native context menu for a click in a page or in the shell. This module loads
 * with the first context menu, so it adds nothing to the start of the browser.
 * @param request - The view and what was clicked in it.
 * @param deps - Settings and the tab path of the composition root.
 */
export async function popupContextMenu(
  request: ContextMenuRequest,
  deps: ContextMenuDependencies,
): Promise<void> {
  const searchTemplate = await deps.searchTemplate();
  const { window, tabId, contents, params, bounds } = request;
  if (contents.isDestroyed() || window.window.isDestroyed()) {
    return;
  }
  // Back and Forward go where the tab goes, also from a view that covers its page, such as the
  // reader view, which Back ends.
  const tab = tabId === undefined ? undefined : window.tabs.get(tabId);
  const entries = buildContextMenu(
    {
      surface: tabId === undefined ? 'shell' : 'page',
      params,
      canGoBack: tab?.canGoBack ?? false,
      canGoForward: tab?.canGoForward ?? false,
      canCopyImage: params.frame?.processId === contents.mainFrame.processId,
      searchTemplate,
      canInspect: tabId !== undefined && !deps.isInternal(contents) && deps.developerTools(),
      pictureInPicture: deps.pictureInPictureEnabled(),
    },
    contextMenuLabels(uiLocale(), process.platform),
    process.platform,
  );
  if (entries.length === 0) {
    return;
  }
  const menu = Menu.buildFromTemplate(entries.map((entry) => menuItem(entry, request, deps)));
  // A menu opened with the keyboard belongs next to the focused element, not at the pointer.
  const position =
    params.menuSourceType === 'keyboard' ? { x: bounds.x + params.x, y: bounds.y + params.y } : {};
  // The menu of the shell, such as of the address bar, keeps rows that hide open while it is.
  const close = tabId === undefined ? window.rows?.menu() : undefined;
  menu.popup({
    window: window.window,
    sourceType: params.menuSourceType,
    ...position,
    // Lets system features of macOS, such as Writing Tools, work on the clicked frame.
    ...(params.frame ? { frame: params.frame } : {}),
    callback: () => close?.(),
  });
}

function menuItem(
  entry: ContextMenuEntry,
  request: ContextMenuRequest,
  deps: ContextMenuDependencies,
): MenuItemConstructorOptions {
  if (entry.type === 'separator') {
    return { type: 'separator' };
  }
  return {
    label: entry.label,
    enabled: entry.enabled,
    // The shortcut is only shown; the view handles the key itself.
    ...(entry.accelerator === undefined
      ? {}
      : { accelerator: entry.accelerator, registerAccelerator: false }),
    click: () => {
      try {
        run(entry.action, request, deps);
      } catch (error: unknown) {
        deps.logger.error('A context menu command failed', error, { action: entry.action.kind });
      }
    },
  };
}

/**
 * Carries out an item in the view that opened the menu. Menu roles would act on the focused
 * view instead, which need not be the clicked one, and macOS would enable them regardless
 * of the edit flags; so every command names its web contents.
 */
function run(
  action: ContextMenuAction,
  request: ContextMenuRequest,
  deps: ContextMenuDependencies,
): void {
  const { window, tabId, contents, params } = request;
  if (contents.isDestroyed()) {
    return;
  }
  switch (action.kind) {
    case 'openTab':
      if (!window.popup) deps.openTab(action.url, contents, action.activate);
      // A popup shows only its page: the tab opens in a regular window, on the same terms.
      else if (mayOpenInNewTab(action.url)) openForPopup(window, action.url, action.activate);
      break;
    case 'download':
      saveAs(contents, action.url);
      break;
    case 'copyText':
      void clipboard
        .writeText(action.text)
        .catch((error: unknown) => deps.logger.error('The address could not be copied', error));
      break;
    case 'copyImage':
      contents.copyImageAt(params.x, params.y);
      break;
    case 'pictureInPicture':
      if (tabId !== undefined) deps.pictureInPicture(request, action.enter);
      break;
    case 'edit':
      contents[action.command]();
      break;
    case 'replaceMisspelling':
      contents.replaceMisspelling(action.word);
      break;
    case 'navigate':
      if (tabId !== undefined && window.tabs.all.some((tab) => tab.id === tabId)) {
        window.tabs.run(tabId, action.command);
      }
      break;
    case 'inspect':
      // A policy may have turned the tools off while the menu was open.
      if (!deps.developerTools()) break;
      // In a window of their own, as F12 opens them, so the page keeps its size.
      if (!contents.isDevToolsOpened()) contents.openDevTools({ mode: 'detach' });
      contents.inspectElement(params.x, params.y);
      break;
  }
}
