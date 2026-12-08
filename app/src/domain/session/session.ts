import * as v from 'valibot';
import { tabPageOf } from '../../shared/internal-pages.ts';
import { TabGroupView } from '../../shared/ipc/shell-contracts.ts';
import { clampRatio } from '../../shared/split-view.ts';
import { defaultWorkspaceId, WorkspaceId } from '../../shared/workspaces.ts';
import {
  currentEntry,
  currentOnly,
  parseTabHistory,
  sessionLimits,
  trimHistory,
} from '../tabs/tab-history.ts';
import type { TabGroup } from '../tabs/tab-strip.ts';
import type { TabHistory } from '../tabs/view-history.ts';
import type { WindowBounds } from '../windows/window-bounds.ts';

/** A flag of a tab or a window, such as whether it is pinned. */
const Flag = v.boolean();

/** The index of an item in a list of a window, such as of a tab among its tabs. */
const Index = v.pipe(v.number(), v.integer(), v.minValue(0));

/** Where a window was on the screens. */
const Bounds = v.object({
  x: v.pipe(v.number(), v.integer()),
  y: v.pipe(v.number(), v.integer()),
  width: v.pipe(v.number(), v.integer(), v.minValue(1)),
  height: v.pipe(v.number(), v.integer(), v.minValue(1)),
});

/**
 * Two tabs that a window showed side by side: the index of the left one among the tabs of the
 * window, the right one being the next, and the share of the width that the left one took.
 */
const SessionSplit = v.object({
  start: Index,
  ratio: v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
});

/** Two tabs that a window showed side by side. */
type SessionSplit = v.InferOutput<typeof SessionSplit>;

/** The group of tabs that a tab of a session was in; `collapsed` tells whether it hid them. */
const SessionGroup = v.object(TabGroupView.entries);

/**
 * A tab as the session keeps it: its address, at most 8,192 characters, its title, at most
 * 1,024, whether it is pinned, and since 0.1.0-beta.7 its back and forward history: its views
 * with their entries, within the limits of the session, the group of tabs that it is in, the
 * workspace that it is in when that is not the default one, and `current` for the active tab
 * of a workspace that its window does not show. `icon` is the index of the icon of its page
 * among the icons of its window.
 */
export interface SessionTab {
  url: string;
  title: string;
  pinned?: boolean;
  icon?: number;
  history?: TabHistory;
  group?: TabGroup;
  workspace?: string;
  current?: boolean;
}

/**
 * A window of a session: its tabs, workspace by workspace, the index of its active tab, which is
 * that of the workspace that it shows, where it was, whether it was maximized, whether people
 * put it in full screen (`fullScreen`, since 0.1.0-beta.7), which a page in full screen does not
 * count as, the pairs of tabs that it showed side by side (`splits`), the workspace that it
 * shows when that is not the default one, and the icons of the pages of its tabs, each once, as
 * `data:` addresses (`icons`).
 */
export interface SessionWindow {
  tabs: SessionTab[];
  active: number;
  bounds?: WindowBounds;
  maximized?: boolean;
  fullScreen?: boolean;
  splits?: SessionSplit[];
  workspace?: string;
  icons?: string[];
}

/**
 * The tabs of the open windows, and where the windows were, as the session keeps them. The
 * format stays at version 1: a field that a later version adds is optional, and objects of
 * version 1 ignore the fields they do not know, so 0.1.0-beta.6 still reads the session of a
 * later version with every tab, such as after a rollback. The windows come in the order in
 * which they were used, the window used last at the end. The browser reads the file field by
 * field with {@link parseSession}.
 */
export interface SessionSnapshot {
  version: 1;
  windows: SessionWindow[];
}

/** The longest title and address a session keeps; longer titles are cut, longer addresses dropped. */
const titleLimit = 1024;
const urlLimit = 8192;

/**
 * How many characters of icons a session keeps in all: 1 MiB. The icons of the tabs of a
 * window that it keeps first take the room first.
 */
export const iconBudget = 1024 * 1024;

/**
 * The icon of a page as a session keeps it: a `data:` address of an image in base64, of at
 * most 32 KiB. The browser checks the image by its bytes before a tab shows it.
 */
const Icon = v.pipe(v.string(), v.maxLength(32 * 1024), v.regex(/^data:image\/[\w.+-]+;base64,/i));

/**
 * What a window of a session keeps besides its tabs, its active tab and the icons of its tabs,
 * such as where it was. Every field is optional, so a session without it reads as before.
 */
export type SessionWindowExtras = Omit<SessionWindow, 'tabs' | 'active' | 'icons'>;

/**
 * Tells whether a session keeps a tab: web pages and the browser's own pages that open in
 * tabs, except the setup guide, which opens on its own when it is due.
 * @param url - The tab's address.
 */
export function keepsUrl(url: string): boolean {
  const page = tabPageOf(url);
  if (page !== undefined) return page !== 'setup';
  return url.length <= urlLimit && /^https?:\/\/[^\s]+$/i.test(url);
}

/** A tab that a session is to keep, with its history as far as it is known. */
export interface KeptTab {
  readonly url: string;
  readonly title: string;
  readonly pinned?: boolean;
  readonly history?: TabHistory | undefined;
  /** The group of tabs that the tab is in, if any. */
  readonly group?: TabGroup | null | undefined;
  /** The workspace that the tab is in; the default one when left out. */
  readonly workspace?: string | undefined;
  /** Whether the tab is the active tab of a workspace that its window does not show. */
  readonly current?: boolean | undefined;
  /** The icon of the tab's page, as a `data:` address. */
  readonly icon?: string | undefined;
}

/**
 * The histories as a session keeps them, by the history of a tab: open tabs give the same
 * history again until their page changes, so each one is cut to the limits only once.
 */
const trimmed = new WeakMap<TabHistory, TabHistory | null>();

/**
 * The history that a session keeps of a tab: within the limits of the session, and only when
 * it shows the tab's address.
 * @param tab - The tab.
 */
function keptHistory(tab: KeptTab): TabHistory | undefined {
  const { history } = tab;
  if (history === undefined) return undefined;
  let kept = trimmed.get(history);
  if (kept === undefined) {
    kept = trimHistory(history, sessionLimits) ?? null;
    trimmed.set(history, kept);
  }
  return kept !== null && currentEntry(kept)?.url === tab.url ? kept : undefined;
}

/**
 * Checks an optional field of a tab or a window of a session on its own, so that a field
 * that cannot be kept costs only itself, and not the tab or the window that holds it.
 * @param schema - What the field must be.
 * @param value - The field, such as what the session file holds for it.
 * @returns The field, or `undefined` when it is missing or not what it must be.
 */
function optionalField<T>(schema: v.GenericSchema<unknown, T>, value: unknown): T | undefined {
  if (value === undefined) return undefined;
  const field = v.safeParse(schema, value);
  return field.success ? field.output : undefined;
}

/**
 * The split views of a window as a session keeps them, with the places of their tabs among
 * the tabs that the session keeps. A pair goes when one of its tabs is not kept, when its tabs
 * are no longer neighbours, when one of them is pinned, or when it shares a tab with a pair
 * before it; a share outside its limits is clamped.
 * @param splits - The pairs, with the places of their left tabs among all tabs of the window.
 * @param places - The place of each tab among the kept tabs, or -1 for a tab that is not kept.
 * @param tabs - The kept tabs.
 */
function keptSplits(
  splits: readonly SessionSplit[],
  places: readonly number[],
  tabs: readonly SessionTab[],
): SessionSplit[] {
  const kept: SessionSplit[] = [];
  for (const pair of splits) {
    const start = places[pair.start] ?? -1;
    const end = places[pair.start + 1] ?? -1;
    const neighbours = start !== -1 && end === start + 1;
    const pinned = tabs[start]?.pinned === true || tabs[end]?.pinned === true;
    const overlaps = kept.some((other) => Math.abs(other.start - start) < 2);
    if (neighbours && !pinned && !overlaps) kept.push({ start, ratio: clampRatio(pair.ratio) });
  }
  return kept;
}

/**
 * The index of a tab's icon among the icons of its window, which takes the icon when it does
 * not have it yet. An icon that is no `data:` address of an image of at most 32 KiB is not
 * kept, and neither is a new one for which the icons of the session have no room left.
 * @param icon - The icon of the tab's page.
 * @param icons - The icons of the window so far.
 * @param room - How many characters of icons the session may still keep.
 */
function keptIcon(
  icon: string | undefined,
  icons: string[],
  room: { icons: number },
): number | undefined {
  if (icon === undefined) return undefined;
  const index = icons.indexOf(icon);
  if (index !== -1) return index;
  if (icon.length > room.icons || !v.is(Icon, icon)) return undefined;
  room.icons -= icon.length;
  return icons.push(icon) - 1;
}

/**
 * The window of a session for some tabs: tabs that a session does not keep are dropped,
 * titles are cut to their limit, and the active tab and the split views move with the tabs
 * that stay. The window keeps each icon of the pages of its tabs once.
 * @param tabs - The window's tabs, in order; `undefined` for a tab that could not be read.
 * @param active - Index of the active tab among them, or -1.
 * @param extras - What else the window keeps, such as where it is and its split views, with
 *   the places of their tabs among `tabs`, as far as it is known.
 * @param room - How many characters of icons the session may still keep, which the icons of
 *   the window take from: the windows of a session share it.
 * @returns The window, or `undefined` when no tab is left.
 */
export function sessionWindow(
  tabs: readonly (KeptTab | undefined)[],
  active: number,
  extras: SessionWindowExtras = {},
  room = { icons: iconBudget },
): SessionWindow | undefined {
  const kept: SessionTab[] = [];
  const places: number[] = [];
  const icons: string[] = [];
  let keptActive = 0;
  tabs.forEach((tab, index) => {
    places.push(-1);
    if (tab === undefined || !keepsUrl(tab.url)) return;
    places[index] = kept.length;
    if (index === active) keptActive = kept.length;
    const history = keptHistory(tab);
    const icon = keptIcon(tab.icon, icons, room);
    kept.push({
      url: tab.url,
      title: tab.title.slice(0, titleLimit),
      ...(tab.pinned === true ? { pinned: true } : {}),
      ...(icon === undefined ? {} : { icon }),
      ...(history === undefined ? {} : { history }),
      ...(tab.group ? { group: tab.group } : {}),
      ...ownWorkspace(tab.workspace),
      ...(tab.current === true ? { current: true } : {}),
    });
  });
  if (kept.length === 0) return undefined;
  const bounds = optionalField(Bounds, extras.bounds);
  // A session without split views writes no field for them, as before.
  const splits = keptSplits(extras.splits ?? [], places, kept);
  return {
    tabs: kept,
    active: keptActive,
    ...(bounds === undefined ? {} : { bounds }),
    ...(extras.maximized === undefined ? {} : { maximized: extras.maximized }),
    ...(extras.fullScreen === undefined ? {} : { fullScreen: extras.fullScreen }),
    ...(splits.length === 0 ? {} : { splits }),
    ...ownWorkspace(extras.workspace),
    ...(icons.length === 0 ? {} : { icons }),
  };
}

/**
 * The workspace of a tab or a window as the session writes it: none for the default workspace,
 * so that a session without workspaces stays as it was.
 * @param workspace - The workspace.
 */
function ownWorkspace(workspace: string | undefined): { workspace?: string } {
  return workspace === undefined || workspace === defaultWorkspaceId ? {} : { workspace };
}

/**
 * A session whose tabs keep only the entry that they show, with its page state, as after the
 * whole history was cleared.
 * @param session - The session.
 */
export function withoutTabHistories(session: SessionSnapshot): SessionSnapshot {
  return {
    version: session.version,
    windows: session.windows.map((window) =>
      Object.assign({}, window, {
        tabs: window.tabs.map((tab) =>
          tab.history === undefined
            ? tab
            : Object.assign({}, tab, { history: currentOnly(tab.history) }),
        ),
      }),
    ),
  };
}

/** Why a start brings the last session back: people asked for it, or the last run crashed. */
export type SessionStart = 'asked' | 'crash';

/**
 * Whether a start brings the last session back. It does when the startup setting or a restart
 * from the settings page asks for it, and after the last run did not quit normally, as after a
 * crash, unless a mandatory policy sets what the browser opens at start, as on shared
 * computers. A recommended policy is a default that people may change, so it does not keep the
 * session away. The setup guide of a new profile opens instead of a session.
 * @param startup - The setting `startup.page`, with whether a mandatory policy sets it.
 * @param start - Whether a restart asks for the session, whether the last run did not quit
 *   normally, and whether the setup guide opens.
 * @returns Why the session comes back, or `undefined` when it does not.
 */
export function sessionStart(
  startup: { readonly value: string; readonly locked: boolean },
  start: { readonly restart: boolean; readonly unclean: boolean; readonly setup: boolean },
): SessionStart | undefined {
  if (start.setup) return undefined;
  if (startup.value === 'restore' || start.restart) return 'asked';
  return start.unclean && !startup.locked ? 'crash' : undefined;
}

/**
 * How many characters of page states a session file keeps at most: 4 MiB. A file that is not
 * larger holds no more; a larger one goes through `fitSession` of `fit-session.ts` first.
 */
export const sessionBudget = 4 * 1024 * 1024;

const StoredSession = v.object({ version: v.literal(1), windows: v.array(v.unknown()) });
/** A window as the session file holds it; its optional fields are read on their own. */
const StoredWindow = v.object({
  tabs: v.array(v.unknown()),
  active: v.number(),
  bounds: v.optional(v.unknown()),
  maximized: v.optional(v.unknown()),
  fullScreen: v.optional(v.unknown()),
  splits: v.optional(v.unknown()),
  workspace: v.optional(v.unknown()),
  icons: v.optional(v.unknown()),
});
/** A tab as the session file holds it; its optional fields are read on their own. */
const StoredTab = v.object({
  url: v.string(),
  title: v.string(),
  pinned: v.optional(v.unknown()),
  icon: v.optional(v.unknown()),
  history: v.optional(v.unknown()),
  group: v.optional(v.unknown()),
  workspace: v.optional(v.unknown()),
  current: v.optional(v.unknown()),
});

/**
 * Reads a stored tab.
 * @param stored - What the session file holds for the tab.
 * @param icons - What the session file holds for the icons of the tab's window.
 * @returns The tab, or `undefined` when its address or title cannot be read.
 */
function storedTab(stored: unknown, icons: readonly unknown[]): KeptTab | undefined {
  const tab = v.safeParse(StoredTab, stored);
  if (!tab.success) return undefined;
  const { url, title, pinned } = tab.output;
  const history =
    tab.output.history === undefined ? undefined : parseTabHistory(tab.output.history, url);
  const group = optionalField(SessionGroup, tab.output.group);
  const icon = optionalField(Index, tab.output.icon);
  return {
    url,
    title,
    ...(optionalField(Flag, pinned) === true ? { pinned: true } : {}),
    ...(history === undefined ? {} : { history }),
    group,
    workspace: optionalField(WorkspaceId, tab.output.workspace),
    current: optionalField(Flag, tab.output.current),
    icon: icon === undefined ? undefined : optionalField(Icon, icons[icon]),
  };
}

/**
 * Reads a stored session. A tab or window that cannot be read is dropped on its own, and so
 * is an optional field of a tab or window, so one damaged entry never costs the rest of the
 * session; an icon that cannot be read costs only the tabs that show it. Tabs that a session
 * does not keep and windows without tabs are dropped, the active tab of each window stays
 * within its tabs, and the icons stay within the budget of a session.
 * @param data - What the session file contained.
 * @returns The session, or `undefined` when nothing is left to restore.
 */
export function parseSession(data: unknown): SessionSnapshot | undefined {
  const session = v.safeParse(StoredSession, data);
  if (!session.success) {
    return undefined;
  }
  const room = { icons: iconBudget };
  const windows = session.output.windows.flatMap((stored): SessionWindow[] => {
    const window = v.safeParse(StoredWindow, stored);
    if (!window.success) return [];
    // A window whose place cannot be read opens where the system puts it.
    const bounds = optionalField(Bounds, window.output.bounds);
    const maximized = optionalField(Flag, window.output.maximized);
    const fullScreen = optionalField(Flag, window.output.fullScreen);
    // Each pair of a split view is read on its own; one that cannot be read costs only itself.
    const splits = optionalField(v.array(v.unknown()), window.output.splits)?.flatMap(
      (pair) => optionalField(SessionSplit, pair) ?? [],
    );
    const workspace = optionalField(WorkspaceId, window.output.workspace);
    const icons = optionalField(v.array(v.unknown()), window.output.icons) ?? [];
    const kept = sessionWindow(
      window.output.tabs.map((tab) => storedTab(tab, icons)),
      window.output.active,
      {
        ...(bounds === undefined ? {} : { bounds }),
        ...(maximized === undefined ? {} : { maximized }),
        ...(fullScreen === undefined ? {} : { fullScreen }),
        ...(splits === undefined ? {} : { splits }),
        ...(workspace === undefined ? {} : { workspace }),
      },
      room,
    );
    return kept === undefined ? [] : [kept];
  });
  return windows.length === 0 ? undefined : { version: 1, windows };
}

/** A tab that opens again, such as from a session, with what it showed. */
export interface RestoredTab {
  readonly url: string;
  /** The title that the tab shows until its page loads and reports its own. */
  readonly title: string;
  readonly pinned?: boolean;
  /** The back and forward history of the tab, whose current entry is the tab's address. */
  readonly history?: TabHistory;
  /**
   * The group of tabs that the tab was in; neighbouring tabs with the same group form it again,
   * with a new id.
   */
  readonly group?: TabGroup | undefined;
  /** The workspace that the tab was in; the default one when left out. */
  readonly workspace?: string | undefined;
  /** Whether the tab was the active tab of a workspace that its window did not show. */
  readonly current?: boolean | undefined;
  /**
   * The icon of the tab's page, as a `data:` address, which the tab shows until its page gives
   * its own.
   */
  readonly icon?: string | undefined;
}

/**
 * Where a window that opens again was: its bounds on the screens, and whether it was
 * maximized or in full screen.
 */
export interface RestoredPlace {
  readonly bounds?: WindowBounds;
  readonly maximized?: boolean;
  readonly fullScreen?: boolean;
}

/** A window that opens again, such as from a session, with its tabs. */
export interface RestoredWindow {
  /** The tabs, in their order. */
  readonly tabs: readonly RestoredTab[];
  /**
   * Index of the active tab among them, the only tab that loads at once; the first tab is
   * active when the index is out of range.
   */
  readonly active: number;
  /** Where the window was; it opens where the system puts it when the place is empty. */
  readonly place: RestoredPlace;
  /**
   * The pairs of tabs that the window shows side by side: the index of the left tab, the right
   * one being the next, and the share of the width of the left one.
   */
  readonly splits?: readonly { readonly start: number; readonly ratio: number }[];
  /** The workspace that the window showed; the default one when left out. */
  readonly workspace?: string | undefined;
}

/**
 * The windows of a session as they open again.
 * @param session - The session, as {@link parseSession} read it.
 */
export function restoredWindows(session: SessionSnapshot): RestoredWindow[] {
  return session.windows.map(
    ({ tabs, active, bounds, maximized, fullScreen, splits, workspace, icons }) => ({
      tabs: tabs.map(({ url, title, pinned, history, group, workspace: space, current, icon }) => ({
        url,
        title,
        pinned: pinned === true,
        ...(history === undefined ? {} : { history }),
        group,
        workspace: space,
        current,
        icon: icon === undefined ? undefined : icons?.[icon],
      })),
      active,
      workspace,
      place: {
        ...(bounds === undefined ? {} : { bounds }),
        ...(maximized === undefined ? {} : { maximized }),
        ...(fullScreen === undefined ? {} : { fullScreen }),
      },
      ...(splits === undefined ? {} : { splits }),
    }),
  );
}
