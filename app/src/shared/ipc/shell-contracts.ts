import * as v from 'valibot';
import { tabStripPositions, toolbarItems, toolbarPlacements } from '../layout.ts';
import { pictureInPictureStates, readerStates } from '../page-tools.ts';
import { splitRatio } from '../split-view.ts';
import { swatches } from '../swatches.ts';
import { Workspace } from '../workspaces.ts';
import { defineEvent, defineRequest, type RequestContract } from './contract.ts';

/** The id of a tab. */
export const TabId = v.pipe(v.string(), v.regex(/^t[0-9a-z]{1,12}$/));
/** A request without a payload. */
export const Empty = v.strictObject({});
/** A response without a payload. */
export const Done = v.null();

/**
 * Why a tab shows no page: it could not be loaded (`error`), the certificate of its site is
 * not trusted (`certificate`), its site has no secure connection (`insecure`), or its
 * renderer is gone (`crashed`). `code` is Chromium's
 * name for the cause, such as `ERR_CONNECTION_REFUSED`; `proceed` tells whether the user
 * may continue to the page after the warning, and `refused` why not past a certificate: a
 * policy (`managed`), a site that asks for secure connections only (`strict`), or a certificate
 * that is revoked or broken (`broken`).
 */
export const TabProblem = v.strictObject({
  kind: v.picklist(['error', 'certificate', 'insecure', 'crashed']),
  code: v.pipe(v.string(), v.regex(/^[A-Z0-9_]{1,64}$/)),
  url: v.pipe(v.string(), v.maxLength(8192)),
  proceed: v.boolean(),
  refused: v.optional(v.picklist(['managed', 'strict', 'broken'])),
});
/** Why a tab shows no page. */
export type TabProblem = v.InferOutput<typeof TabProblem>;

/** The key of a page icon that the browser keeps; the shell asks for the icon by it. */
export const FaviconKey = v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/));

/** The id of a group of tabs, unique in its window. */
export const GroupId = v.pipe(v.string(), v.regex(/^g[0-9a-z]{1,12}$/));

/**
 * A group of neighbouring tabs: its id, its name, which may be empty, its color and whether
 * its tabs are hidden behind its chip. Each tab of the group carries it, and the session keeps
 * it with each tab.
 */
export const TabGroupView = v.strictObject({
  id: GroupId,
  name: v.pipe(v.string(), v.maxLength(50)),
  color: v.picklist(swatches),
  collapsed: v.boolean(),
});

/** A count, such as of the requests that the content blocker blocked. */
const Count = v.pipe(v.number(), v.integer(), v.minValue(0));

/**
 * One tab as the shell displays it. `blocked` counts the requests that the content blocker
 * blocked on the current page, and `popups` the pop-ups that the pop-up blocker blocked there, as
 * no click opened them; `blocking` tells whether the blocker works on the page, with
 * `none` for pages it never touches; `bookmarked` tells whether the page has a bookmark;
 * `problem` why the tab shows no page, which the shell then shows in its place;
 * `certificateException` whether the page is from a site whose certificate was not trusted
 * and was accepted after the warning, so its connection does not count as secure;
 * `zoom` the zoom factor of the page, 1 for 100 %; `favicon` the key of the page's icon;
 * `audible` whether the page plays sound, `muted` whether its sound is muted, `pinned`
 * whether the tab is pinned, `sleeping` whether the tab has no page loaded, as a tab that
 * was put to sleep or a restored tab that was not shown yet, which loads once it is shown,
 * `split` which side of a split view the tab is, or `null` for a tab that is in none,
 * `group` the group of tabs that the tab is in, or `null`, `reader` whether its page has an
 * article that the reader view shows, and whether the reader view shows it now, and
 * `pictureInPicture` whether a video of its page plays, which picture in picture can show, or
 * shows in it now.
 */
export const TabView = v.strictObject({
  id: TabId,
  title: v.string(),
  url: v.string(),
  loading: v.boolean(),
  canGoBack: v.boolean(),
  canGoForward: v.boolean(),
  blocked: Count,
  popups: Count,
  blocking: v.picklist(['on', 'off', 'none', 'failed']),
  bookmarked: v.boolean(),
  problem: v.nullable(TabProblem),
  certificateException: v.boolean(),
  zoom: v.pipe(v.number(), v.minValue(0.25), v.maxValue(5)),
  favicon: v.nullable(FaviconKey),
  audible: v.boolean(),
  muted: v.boolean(),
  pinned: v.boolean(),
  sleeping: v.boolean(),
  split: v.nullable(v.picklist(['start', 'end'])),
  group: v.nullable(TabGroupView),
  reader: v.picklist(readerStates),
  pictureInPicture: v.picklist(pictureInPictureStates),
});
/** One tab as the shell displays it. */
export type TabView = v.InferOutput<typeof TabView>;

/** The share of the width that the left side of a split view takes. */
export const SplitRatio = v.pipe(
  v.number(),
  v.minValue(splitRatio.min),
  v.maxValue(splitRatio.max),
);

/** A bookmark or folder of the bookmarks bar; folders have no address. */
export const BarItem = v.strictObject({
  id: v.number(),
  title: v.string(),
  url: v.nullable(v.string()),
});
/** A bookmark or folder of the bookmarks bar. */
export type BarItem = v.InferOutput<typeof BarItem>;

/** The find bar of the active tab: what it looks for, the current match and their number. */
export const FindState = v.strictObject({
  query: v.pipe(v.string(), v.maxLength(1000)),
  active: v.pipe(v.number(), v.integer(), v.minValue(0)),
  matches: v.pipe(v.number(), v.integer(), v.minValue(0)),
});
/** The find bar of the active tab. */
export type FindState = v.InferOutput<typeof FindState>;

/**
 * Where the window controls lie in the top row when the browser draws the title bar: at its
 * start or end, how much room they take and how high the row is. The state has `null` with
 * the system's title bar and in full screen, where the system hides the controls. On Windows
 * and Linux, the shell takes their place and room from the window once the window reports them.
 */
const TitleBarArea = v.strictObject({
  side: v.picklist(['start', 'end']),
  size: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(400)),
  height: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(200)),
});

/**
 * The downloads button: how many downloads run and how much of them is done, from 0 to 1,
 * or `null` while a size is unknown. The button shows once the browser downloaded something.
 */
const DownloadsSummary = v.strictObject({
  active: Count,
  progress: v.nullable(v.pipe(v.number(), v.minValue(0), v.maxValue(1))),
});

/**
 * The popover of a button of the shell that the overlay shows, so that the button shows it as
 * open: the browser menu, the menu of a folder of the bookmarks bar with the folder's id (that
 * of the bookmarks bar itself for its » button), the popover of the bookmark star, the shield's,
 * the list of downloads, the list of the workspaces, the popover of a group of tabs at its
 * chip, site information at the chip of the connection, the popover of the sign of protected
 * media and the pop-ups that the pop-up blocker blocked. `folder` is `null` for all but
 * folders. Rows that hide show while one is open.
 */
export const ShellPopover = v.strictObject({
  kind: v.picklist([
    'menu',
    'folder',
    'bookmark',
    'shield',
    'downloads',
    'workspaces',
    'group',
    'site',
    'protectedMedia',
    'popups',
  ]),
  folder: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
});
/** The popover of a button of the shell that the overlay shows. */
export type ShellPopover = v.InferOutput<typeof ShellPopover>;

/**
 * The rows at the top of the window: where the toolbar is, in a row of its own or in the row
 * of the tabs, and, while the tabs and the toolbar hide until they are needed, whether they
 * show now, what stays of them while they hide, an `edge` or a `title` row with the site, and
 * how high that is, where the page starts. `hiding` is `null` while the rows always show.
 */
export const TopRowsView = v.strictObject({
  toolbar: v.picklist(toolbarPlacements),
  hiding: v.nullable(
    v.strictObject({
      shown: v.boolean(),
      rest: v.picklist(['edge', 'title']),
      height: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(200)),
    }),
  ),
});

/**
 * Everything the shell renders. Sent as a whole after changes, at most once per frame.
 * `popup` tells whether the window is a popup that a page opened, which shows only that page:
 * the shell leaves out the tab strip and the bookmarks bar, and its address cannot be edited.
 * `bookmarksBar` is `null` while the bookmarks bar is hidden, `find` while the find bar is
 * closed, and `downloads` until the browser downloaded something; `private` tells whether
 * the window is a private window, `home` whether the toolbar has a home button,
 * `defaultZoom` the zoom of sites without a zoom of their own, `toolbar` the buttons next
 * to the address bar in their order, and `covered` whether the overlay covers the window, as a
 * popover or a question does, so that a click next to it reaches the overlay instead of moving
 * the window, `popover` the popover of a button of the shell that the overlay shows, or
 * `null`, `split` the split view of the active tab, with its left and right tab and the
 * share of the left one, or `null` while the active tab shows alone, `workspace` the workspace
 * that the window shows, or `null` in private windows, in popups and while workspaces are off,
 * which have no button of workspaces, and `workspaces` every workspace of the profile then, for
 * the targets of a dragged tab, and `layout` the rows at the top of the window.
 */
export const ShellState = v.strictObject({
  tabs: v.array(TabView),
  activeTabId: v.nullable(TabId),
  tabStrip: v.picklist(tabStripPositions),
  popup: v.boolean(),
  bookmarksBar: v.nullable(v.array(BarItem)),
  find: v.nullable(FindState),
  downloads: v.nullable(DownloadsSummary),
  private: v.boolean(),
  home: v.boolean(),
  defaultZoom: v.number(),
  toolbar: v.array(v.picklist(toolbarItems)),
  titleBar: v.nullable(TitleBarArea),
  covered: v.boolean(),
  popover: v.nullable(ShellPopover),
  split: v.nullable(v.strictObject({ start: TabId, end: TabId, ratio: SplitRatio })),
  workspace: v.nullable(Workspace),
  workspaces: v.array(Workspace),
  layout: TopRowsView,
});
/** Everything the shell renders. */
export type ShellState = v.InferOutput<typeof ShellState>;

const TabRequest = v.strictObject({ tabId: TabId });

/** Returns the current state; the shell calls it once at startup. */
export const GetShellState = defineRequest({
  channel: 'shell.getState',
  request: Empty,
  response: ShellState,
  capability: 'shell',
});

/** Opens a new tab, optionally with a URL or search input. */
export const OpenTab = defineRequest({
  channel: 'tabs.open',
  request: v.strictObject({ input: v.optional(v.pipe(v.string(), v.maxLength(8192))) }),
  response: v.strictObject({ tabId: TabId }),
  capability: 'shell',
});

/** Shows a tab. */
export const ActivateTab = defineRequest({
  channel: 'tabs.activate',
  request: TabRequest,
  response: Done,
  capability: 'shell',
});

/** Closes a tab. */
export const CloseTab = defineRequest({
  channel: 'tabs.close',
  request: TabRequest,
  response: Done,
  capability: 'shell',
});

/** Navigates a tab to what the user typed in the address bar. */
export const NavigateTab = defineRequest({
  channel: 'tabs.navigate',
  request: v.strictObject({
    tabId: TabId,
    input: v.pipe(v.string(), v.minLength(1), v.maxLength(8192)),
  }),
  response: Done,
  capability: 'shell',
});

/** History and loading actions of a tab; `home` opens the home page in it. */
export const TabAction = defineRequest({
  channel: 'tabs.action',
  request: v.strictObject({
    tabId: TabId,
    action: v.picklist(['back', 'forward', 'reload', 'stop', 'home']),
  }),
  response: Done,
  capability: 'shell',
});

/** Space the shell occupies at the window edges, in CSS pixels; web content fills the rest. */
export const SetShellInsets = defineRequest({
  channel: 'shell.setInsets',
  request: v.strictObject({
    top: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2000)),
    right: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2000)),
    bottom: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2000)),
    left: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2000)),
  }),
  response: Done,
  capability: 'shell',
  ratePerSecond: 120,
});

/** Sent to the shell when its state changed. */
export const ShellStateChanged = defineEvent({
  channel: 'shell.stateChanged',
  payload: ShellState,
  capability: 'shell',
});

/**
 * Asks the shell to run a UI command, such as focusing the address bar after a shortcut, its
 * first or last control after Tab or Shift+Tab left the page, or opening the browser menu or the
 * popover of the bookmark star at its button, which only the shell knows. With `focus.pane`, F6
 * or Shift+F6 goes between the address bar and the problem of a page that the shell shows in the
 * page's place.
 */
export const ShellCommand = defineEvent({
  channel: 'shell.command',
  payload: v.picklist([
    'omnibox.focus',
    'omnibox.done',
    'find.focus',
    'focus.first',
    'focus.last',
    'focus.pane',
    'downloads.open',
    'menu.open',
    'bookmark.edit',
    'workspaces.open',
  ]),
  capability: 'shell',
});

/**
 * The request contracts of the shell that its first paint needs; the others are in
 * `shell-later-contracts.ts`.
 */
export const shellRequests: readonly RequestContract<unknown, unknown>[] = [
  GetShellState,
  OpenTab,
  ActivateTab,
  CloseTab,
  NavigateTab,
  TabAction,
  SetShellInsets,
];
