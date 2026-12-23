import * as v from 'valibot';
import { certificateReasons, siteConnections } from '../connection.ts';
import { dialogMessageLimit, dialogValueLimit } from '../page-dialogs.ts';
import { shortcutPattern, windowCommands } from '../shortcuts.ts';
import { swatches } from '../swatches.ts';
import { workspaceIcons } from '../workspace-icons.ts';
import { Workspace, WorkspaceId, workspaceLimit, workspaceNameLimit } from '../workspaces.ts';
import { defineEvent, defineRequest } from './contract.ts';
import { OverlayAnchor } from './overlay-anchor.ts';
import { FaviconKey, GroupId } from './shell-contracts.ts';

/**
 * The content blocker's popover for the active tab: the domain that an exception covers,
 * such as `example.com`, the requests blocked on the page, whether the blocker blocks on
 * the site, whether it is on at all, so that the switch for the site can be used, and
 * whether it has no usable filter data.
 */
const ShieldPopover = v.strictObject({
  kind: v.literal('shield'),
  anchor: OverlayAnchor,
  site: v.pipe(v.string(), v.maxLength(253)),
  blocked: v.pipe(v.number(), v.integer(), v.minValue(0)),
  on: v.boolean(),
  available: v.boolean(),
  // A policy sets the sites without blocking, so the switch cannot change them.
  managed: v.boolean(),
  failed: v.boolean(),
});

/** Most pop-ups that the popover of the pop-up blocker lists for a page: the latest ones. */
export const blockedPopupLimit = 20;

/** The longest address of a pop-up that the popover lists, in characters; longer ones only count. */
export const blockedPopupLength = 8192;

/**
 * The popover of the pop-up blocker for the active tab: the host of its site, with the port if
 * it has one, the addresses of the pop-ups that the page opened without a click, in the order in
 * which they were blocked, which leave out those too long to list, and whether people allowed the
 * site to open pop-ups since.
 */
const PopupsPopover = v.strictObject({
  kind: v.literal('popups'),
  anchor: OverlayAnchor,
  site: v.pipe(v.string(), v.maxLength(300)),
  popups: v.pipe(
    v.array(v.pipe(v.string(), v.maxLength(blockedPopupLength))),
    v.maxLength(blockedPopupLimit),
  ),
  allowed: v.boolean(),
});

/**
 * A site, or a proxy, that asks for a user name and password: its host, the realm that it
 * names, and whether the connection is encrypted. In a split view, `pane` is the side of the
 * page, over which the question shows; the questions below have it as well.
 */
const LoginPrompt = v.strictObject({
  kind: v.literal('login'),
  host: v.pipe(v.string(), v.maxLength(300)),
  realm: v.pipe(v.string(), v.maxLength(300)),
  proxy: v.boolean(),
  secure: v.boolean(),
  pane: v.optional(OverlayAnchor),
});

/**
 * A site that asks for permissions: the question's number, the site's host with the port if it
 * has one, and what it wants.
 */
const PermissionPrompt = v.strictObject({
  kind: v.literal('permission'),
  id: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  site: v.pipe(v.string(), v.maxLength(300)),
  permissions: v.pipe(
    v.array(v.picklist(['camera', 'microphone', 'location', 'notifications', 'clipboard'])),
    v.minLength(1),
    v.maxLength(5),
  ),
  pane: v.optional(OverlayAnchor),
});

/**
 * A site that waits for a security key or a passkey: the number of the request, the site, and
 * the accounts to choose from when the key holds several for the site, each with its name and
 * the name that it shows.
 */
const SecurityKeyPrompt = v.strictObject({
  kind: v.literal('securityKey'),
  id: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  site: v.pipe(v.string(), v.maxLength(300)),
  accounts: v.pipe(
    v.array(
      v.strictObject({
        name: v.pipe(v.string(), v.maxLength(300)),
        displayName: v.pipe(v.string(), v.maxLength(300)),
      }),
    ),
    v.maxLength(100),
  ),
  pane: v.optional(OverlayAnchor),
});

/**
 * The question to save the password that a sign-in form of a site sent, or to update the saved
 * password of its user name: the question's number, which its answer names, the site's host
 * with the port if it has one, and the user name, which people may change. The password itself
 * stays in the browser process.
 */
const SavePasswordPrompt = v.strictObject({
  kind: v.literal('savePassword'),
  id: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  site: v.pipe(v.string(), v.maxLength(300)),
  username: v.pipe(v.string(), v.maxLength(1024)),
  update: v.boolean(),
  pane: v.optional(OverlayAnchor),
});

/** The question to save the password of a sign-in. */
export type SavePasswordPrompt = v.InferOutput<typeof SavePasswordPrompt>;

/**
 * The saved accounts of a site below a field of its sign-in form, by their user names, the one
 * used last first, and whether the keyboard asked for them, which gives the list the focus. The
 * passwords stay in the browser process.
 */
const PasswordAccounts = v.strictObject({
  kind: v.literal('passwordAccounts'),
  site: v.pipe(v.string(), v.maxLength(300)),
  accounts: v.pipe(
    v.array(v.pipe(v.string(), v.maxLength(1024))),
    v.minLength(1),
    v.maxLength(100),
  ),
  keyboard: v.boolean(),
});

/** The saved accounts below a field of a sign-in form. */
export type PasswordAccounts = v.InferOutput<typeof PasswordAccounts>;

/**
 * The popover of the address bar's sign for a page that asked for protected video or music,
 * which Astela cannot play yet, at its button.
 */
const ProtectedMediaPopover = v.strictObject({
  kind: v.literal('protectedMedia'),
  anchor: OverlayAnchor,
});

/**
 * A short notice at the top of a page that took the whole screen or the mouse pointer: the
 * site's host with the port if it has one, shortened at its start, and how to leave; without
 * a site for a page whose origin names none. It takes no focus and no keys.
 */
const PageNotice = v.strictObject({
  kind: v.literal('notice'),
  notice: v.picklist(['fullScreen', 'pointerLock']),
  site: v.optional(v.pipe(v.string(), v.maxLength(300))),
});

/** A notice above a page. */
export type PageNotice = v.InferOutput<typeof PageNotice>;

/**
 * A dialog of a page, `alert()`, `confirm()` or `prompt()`, which shows over the page of its
 * tab: its number, which its answer names, the host of the frame that asks, empty for a page
 * without one, such as a file, whether that frame is embedded in a page of another origin, the
 * message as plain text, the text that the field of `prompt()` starts with, and whether the
 * question offers to stop the dialogs of the site, from its second dialog in the page on. The
 * overlay lies over the page itself, so the question needs no side of a split view.
 */
const PageDialog = v.strictObject({
  kind: v.literal('dialog'),
  id: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  type: v.picklist(['alert', 'confirm', 'prompt']),
  site: v.pipe(v.string(), v.maxLength(300)),
  embedded: v.boolean(),
  message: v.pipe(v.string(), v.maxLength(dialogMessageLimit)),
  value: v.pipe(v.string(), v.maxLength(dialogValueLimit)),
  stop: v.boolean(),
});

/** A dialog of a page. */
export type PageDialog = v.InferOutput<typeof PageDialog>;

/**
 * A site that wants to see a screen or a window, and the screens and windows to choose from:
 * their names, and small pictures of them as JPEG data URLs, empty when the system has none.
 */
const ScreenPicker = v.strictObject({
  kind: v.literal('screen'),
  site: v.pipe(v.string(), v.maxLength(300)),
  sources: v.pipe(
    v.array(
      v.strictObject({
        id: v.pipe(v.string(), v.maxLength(200)),
        name: v.pipe(v.string(), v.maxLength(500)),
        screen: v.boolean(),
        thumbnail: v.pipe(
          v.string(),
          v.maxLength(400_000),
          v.regex(/^(?:data:image\/jpeg;base64,[A-Za-z0-9+/=]*)?$/),
        ),
      }),
    ),
    v.minLength(1),
    v.maxLength(100),
  ),
  pane: v.optional(OverlayAnchor),
});

/**
 * The list of downloads at its button, newest first: each one's name, where it stands, its
 * bytes, whether it is paused and whether its file is still there.
 */
const DownloadsPanel = v.strictObject({
  kind: v.literal('downloads'),
  anchor: OverlayAnchor,
  items: v.pipe(
    v.array(
      v.strictObject({
        id: v.pipe(v.number(), v.integer(), v.minValue(1)),
        name: v.pipe(v.string(), v.maxLength(1000)),
        state: v.picklist(['progressing', 'completed', 'cancelled', 'interrupted']),
        received: v.pipe(v.number(), v.minValue(0)),
        total: v.pipe(v.number(), v.minValue(0)),
        paused: v.boolean(),
        exists: v.boolean(),
      }),
    ),
    v.maxLength(100),
  ),
});

/**
 * The suggestions of the address bar below it: what Enter would do, open tabs, bookmarks and
 * visited pages, and the one that the arrow keys chose, or -1.
 */
const SuggestionList = v.strictObject({
  kind: v.literal('suggestions'),
  items: v.pipe(
    v.array(
      v.strictObject({
        kind: v.picklist(['search', 'url', 'tab', 'bookmark', 'history']),
        title: v.pipe(v.string(), v.maxLength(1024)),
        url: v.pipe(v.string(), v.maxLength(8192)),
      }),
    ),
    v.maxLength(8),
  ),
  selected: v.pipe(v.number(), v.integer(), v.minValue(-1), v.maxValue(7)),
});

/**
 * The text of an item of a menu. On Windows and Linux, `&` marks the access key of the letter
 * after it, and `&&` stands for an `&` of its own; macOS has no access keys.
 */
const MenuLabel = v.pipe(v.string(), v.maxLength(300));
/** The shortcut that an item shows, in the notation of the tables of shortcuts, or none. */
const MenuShortcut = v.nullable(v.pipe(v.string(), v.maxLength(40), v.regex(shortcutPattern)));
/** The icon of an item: bookmarks and folders of the bookmarks bar have one. */
const MenuIcon = v.nullable(v.picklist(['bookmark', 'folder']));

/**
 * An item of a menu that runs something, and whether it can run now; an item that turns
 * something on and off, such as the reader view, tells whether it is on.
 */
const MenuItem = v.strictObject({
  type: v.literal('item'),
  label: MenuLabel,
  shortcut: MenuShortcut,
  enabled: v.boolean(),
  icon: MenuIcon,
  checked: v.exactOptional(v.boolean()),
});

/** An item of a menu that opens a submenu next to it. */
const MenuSubmenu = v.strictObject({
  type: v.literal('submenu'),
  label: MenuLabel,
  enabled: v.boolean(),
  icon: MenuIcon,
});

/** A line between the groups of a menu. */
const MenuSeparator = v.strictObject({ type: v.literal('separator') });

/** The parts of the zoom row of the browser menu. */
const zoomParts = ['zoomOut', 'reset', 'zoomIn', 'fullScreen'] as const;

/**
 * The zoom row of the browser menu: the zoom of the active tab's page, `null` without a page
 * that zooms, whether it can zoom in and out from there, whether the window is in full screen,
 * and the names and shortcuts of its buttons.
 */
const MenuZoom = v.strictObject({
  type: v.literal('zoom'),
  label: MenuLabel,
  zoom: v.nullable(v.pipe(v.number(), v.minValue(0.25), v.maxValue(5))),
  canZoomIn: v.boolean(),
  canZoomOut: v.boolean(),
  fullScreen: v.boolean(),
  labels: v.strictObject({
    zoomOut: MenuLabel,
    reset: MenuLabel,
    zoomIn: MenuLabel,
    fullScreen: MenuLabel,
  }),
  shortcuts: v.strictObject({
    zoomOut: MenuShortcut,
    reset: MenuShortcut,
    zoomIn: MenuShortcut,
    fullScreen: MenuShortcut,
  }),
});

/** An entry of a menu. */
const MenuEntry = v.variant('type', [MenuItem, MenuSubmenu, MenuSeparator, MenuZoom]);

/**
 * One level of a menu: the menu itself, or a submenu that is open, with the place of the item
 * that opened it in the level before, its name and its entries.
 */
const MenuLevel = v.strictObject({
  parent: v.pipe(v.number(), v.integer(), v.minValue(-1), v.maxValue(500)),
  label: MenuLabel,
  items: v.pipe(v.array(MenuEntry), v.maxLength(501)),
});

/**
 * A menu at its button, such as the browser menu or a folder of the bookmarks bar, with its
 * submenus that are open: the edge of the button that it lines up with, `auto` for the end of
 * a button in the right half of the window and the start otherwise, whether the keyboard
 * opened it, so that its first item takes the focus and the access keys show, and whether it
 * is a menu of macOS, which has none.
 */
const MenuPopover = v.strictObject({
  kind: v.literal('menu'),
  anchor: OverlayAnchor,
  align: v.picklist(['start', 'end', 'auto']),
  keyboard: v.boolean(),
  mac: v.boolean(),
  levels: v.pipe(v.array(MenuLevel), v.minLength(1), v.maxLength(21)),
});

/** A menu at its button. */
export type MenuPopover = v.InferOutput<typeof MenuPopover>;
/** One level of a menu. */
export type MenuLevel = v.InferOutput<typeof MenuLevel>;
/** An entry of a menu. */
export type MenuEntry = v.InferOutput<typeof MenuEntry>;
/** A part of the zoom row of the browser menu. */
export type ZoomPart = (typeof zoomParts)[number];

/**
 * The popover of the bookmark star for the page of the active tab: whether the star just added
 * the bookmark, the bookmark's id, name and folder, and the folders to move it to, each with
 * its depth below the bookmarks bar or the other bookmarks.
 */
const BookmarkEditor = v.strictObject({
  kind: v.literal('bookmark'),
  anchor: OverlayAnchor,
  added: v.boolean(),
  id: v.pipe(v.number(), v.integer(), v.minValue(1)),
  title: v.pipe(v.string(), v.maxLength(1024)),
  folder: v.pipe(v.number(), v.integer(), v.minValue(1)),
  folders: v.pipe(
    v.array(
      v.strictObject({
        id: v.pipe(v.number(), v.integer(), v.minValue(1)),
        title: v.pipe(v.string(), v.maxLength(1024)),
        depth: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(20)),
      }),
    ),
    v.minLength(1),
    v.maxLength(500),
  ),
});

/** The popover of the bookmark star. */
export type BookmarkEditor = v.InferOutput<typeof BookmarkEditor>;

/** The longest name of a group of tabs. */
const GroupName = v.pipe(v.string(), v.maxLength(50));

/**
 * The popover of a group of tabs at its chip: the id, name and color of the group, which the
 * popover changes at once, and the buttons for a new tab in the group, for ending the group
 * and for closing its tabs.
 */
const GroupEditor = v.strictObject({
  kind: v.literal('group'),
  anchor: OverlayAnchor,
  id: GroupId,
  name: GroupName,
  color: v.picklist(swatches),
});

/** The popover of a group of tabs. */
export type GroupEditor = v.InferOutput<typeof GroupEditor>;

/**
 * A workspace in the list of the workspaces: the workspace, how many tabs it has in the window
 * of the list, whether one of them plays sound, and the shortcut that shows it, if any.
 */
const WorkspaceItem = v.strictObject({
  ...Workspace.entries,
  tabs: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000)),
  audible: v.boolean(),
  shortcut: v.nullable(v.pipe(v.string(), v.maxLength(40), v.regex(shortcutPattern))),
});

/**
 * The list of the workspaces at the button of the workspaces: the workspaces in their order,
 * the one that the window shows, whether the list is full, so that no workspace can be added,
 * and whether the browser runs on macOS, whose shortcuts look different.
 */
const WorkspaceList = v.strictObject({
  kind: v.literal('workspaces'),
  anchor: OverlayAnchor,
  mac: v.boolean(),
  current: WorkspaceId,
  full: v.boolean(),
  items: v.pipe(v.array(WorkspaceItem), v.minLength(1), v.maxLength(workspaceLimit)),
});

/** The list of the workspaces. */
export type WorkspaceList = v.InferOutput<typeof WorkspaceList>;

/** A command of the window. */
const PaletteCommandId = v.picklist(windowCommands);

/** The name of a row of the settings page, such as `appearance.density`, or of a section. */
const SettingsRowId = v.pipe(v.string(), v.regex(/^[a-z][a-zA-Z0-9.-]{0,63}$/));

/**
 * The command palette, which covers the window: the number of the time it opened, which its
 * requests name, whether it searches everything or the open tabs, the area of the pages that it
 * lies at the top of, whether it runs on macOS, whether the tab strip is at a side, the commands
 * that can run now with their shortcuts, the commands that the palette ran last, and the rows of
 * the settings page whose setting the browser does not offer on this system.
 */
const CommandPalette = v.strictObject({
  kind: v.literal('palette'),
  session: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  scope: v.picklist(['all', 'tabs']),
  area: OverlayAnchor,
  mac: v.boolean(),
  vertical: v.boolean(),
  commands: v.pipe(
    v.array(
      v.strictObject({
        id: PaletteCommandId,
        shortcuts: v.pipe(
          v.array(v.pipe(v.string(), v.maxLength(40), v.regex(shortcutPattern))),
          v.maxLength(4),
        ),
      }),
    ),
    v.maxLength(100),
  ),
  recent: v.pipe(v.array(PaletteCommandId), v.maxLength(5)),
  absent: v.pipe(v.array(SettingsRowId), v.maxLength(100)),
});

/** The command palette. */
export type CommandPalette = v.InferOutput<typeof CommandPalette>;

/** A name of a certificate, or of the authority that issued it. */
const CertificateName = v.pipe(v.string(), v.maxLength(300));

/**
 * What site information shows of a certificate: whom it was issued to and by, the
 * organizations of both, when it is valid, in seconds since 1970, its SHA-256 fingerprint as
 * Electron writes it (`sha256/` and Base64), the authorities that it was issued through, up to
 * the root, and whether Chromium knows that root as one that the system trusts by default:
 * `null` when Chromium did not check the certificate, or found it not trusted.
 */
const CertificateSummary = v.strictObject({
  subject: CertificateName,
  subjectOrganization: CertificateName,
  issuer: CertificateName,
  issuerOrganization: CertificateName,
  validFrom: v.pipe(v.number(), v.safeInteger()),
  validUntil: v.pipe(v.number(), v.safeInteger()),
  fingerprint: v.pipe(v.string(), v.maxLength(100), v.regex(/^(?:sha256\/[A-Za-z0-9+/=]*)?$/)),
  chain: v.pipe(v.array(CertificateName), v.maxLength(8)),
  knownRoot: v.nullable(v.boolean()),
});

/** What site information shows of a certificate. */
export type CertificateSummary = v.InferOutput<typeof CertificateSummary>;

/** The number of the time that site information opened, which its requests name. */
const SiteInfoId = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

/**
 * A permission of a site that it asked for and that was decided, or whether its pages may open
 * pop-ups without a click, and whether it is allowed.
 */
const SitePermissionRow = v.strictObject({
  name: v.picklist(['camera', 'microphone', 'location', 'notifications', 'clipboard', 'popups']),
  allowed: v.boolean(),
});

/**
 * Site information for the page of the active tab at the chip of its connection: the number
 * of the time it opened, which its requests name, so that they act only on the site that it
 * shows; the host of the page with its port; what the connection is, why its certificate is not
 * trusted and Chromium's name for the error, such as `ERR_CERT_DATE_INVALID`; the certificate,
 * `null` when the browser did not see it; whether the tab shows a loaded web page, which has
 * permissions, cookies and the content blocker, unlike a warning; whether it is a private
 * window; the permissions that were decided for the page's origin, whether a policy manages
 * them, and whether one changed since the popover opened, which a reload of the page applies;
 * how many cookies the site has, `null` until they are counted; the site whose cookies count,
 * such as `example.com` for `www.example.com`; whether its cookies and data were just deleted;
 * and the content blocker on the page, `null` where it does not work.
 */
const SiteInformation = v.strictObject({
  kind: v.literal('site'),
  id: SiteInfoId,
  anchor: OverlayAnchor,
  host: v.pipe(v.string(), v.maxLength(300)),
  connection: v.picklist(siteConnections),
  reason: v.nullable(v.picklist(certificateReasons)),
  code: v.pipe(v.string(), v.regex(/^[A-Z0-9_]{0,64}$/)),
  certificate: v.nullable(CertificateSummary),
  page: v.boolean(),
  private: v.boolean(),
  permissions: v.pipe(v.array(SitePermissionRow), v.maxLength(6)),
  managed: v.boolean(),
  changed: v.boolean(),
  cookies: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0))),
  site: v.pipe(v.string(), v.maxLength(300)),
  cleared: v.boolean(),
  blocker: v.nullable(
    v.strictObject({
      site: v.pipe(v.string(), v.maxLength(253)),
      blocked: v.pipe(v.number(), v.integer(), v.minValue(0)),
      on: v.boolean(),
      available: v.boolean(),
      // A policy sets the sites without blocking, as for the shield.
      managed: v.boolean(),
      failed: v.boolean(),
    }),
  ),
});

/** Site information for the page of the active tab. */
export type SiteInformation = v.InferOutput<typeof SiteInformation>;

/** What the overlay shows, or `null` when it is closed. */
// A union rather than a variant: the union is in the bundle of the browser process anyway.
export const OverlayContent = v.nullable(
  v.union([
    ShieldPopover,
    PopupsPopover,
    LoginPrompt,
    PermissionPrompt,
    SecurityKeyPrompt,
    SavePasswordPrompt,
    PasswordAccounts,
    ProtectedMediaPopover,
    PageNotice,
    PageDialog,
    ScreenPicker,
    DownloadsPanel,
    SuggestionList,
    MenuPopover,
    BookmarkEditor,
    CommandPalette,
    GroupEditor,
    WorkspaceList,
    SiteInformation,
  ]),
);

/** The content of an open overlay. */
export type OverlayContent = NonNullable<v.InferOutput<typeof OverlayContent>>;

/** Asks for what the overlay shows; the page asks once it has loaded. */
export const GetOverlay = defineRequest({
  channel: 'overlay.get',
  request: v.strictObject({}),
  response: OverlayContent,
  capability: 'overlay',
});

/** Tells the overlay page what to show from now on. */
export const OverlayChanged = defineEvent({
  channel: 'overlay.changed',
  payload: OverlayContent,
  capability: 'overlay',
});

/** Closes the overlay, for example after a click next to the popover. */
export const CloseOverlay = defineRequest({
  channel: 'overlay.close',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Tells that what closed has left the page, after the motion of its exit, so the overlay may
 * leave the window.
 */
export const OverlayExited = defineRequest({
  channel: 'overlay.exited',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'overlay',
});

/** A level of an open menu, and a place among its entries. */
const MenuPlace = {
  level: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(20)),
  index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(500)),
};

/**
 * Chooses an item of the open menu by its place, or a part of its zoom row; `newTab` opens a
 * bookmark in a new tab, as Ctrl or Command with a click or Enter does. The browser process
 * finds what the place stands for in the menu that it sent.
 */
export const ChooseMenuItem = defineRequest({
  channel: 'overlay.chooseMenuItem',
  request: v.strictObject({
    ...MenuPlace,
    part: v.optional(v.picklist(zoomParts)),
    newTab: v.boolean(),
  }),
  response: v.null(),
  capability: 'overlay',
});

/** Opens the submenu of an item of the open menu, and closes the submenus after its level. */
export const OpenSubmenu = defineRequest({
  channel: 'overlay.openSubmenu',
  request: v.strictObject(MenuPlace),
  response: v.null(),
  capability: 'overlay',
});

/** Gives the bookmark of the star's popover a name and a folder, and closes the popover. */
export const SaveBookmark = defineRequest({
  channel: 'overlay.saveBookmark',
  request: v.strictObject({
    id: v.pipe(v.number(), v.integer(), v.minValue(1)),
    title: v.pipe(v.string(), v.maxLength(1024)),
    folder: v.pipe(v.number(), v.integer(), v.minValue(1)),
  }),
  response: v.null(),
  capability: 'overlay',
});

/** Removes every bookmark of the page of the star's popover, and closes the popover. */
export const RemoveBookmark = defineRequest({
  channel: 'overlay.removeBookmark',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Names or colors the group of the popover of a group, while people type or choose; the
 * popover stays open, and the page keeps what it shows.
 */
export const EditGroup = defineRequest({
  channel: 'overlay.editGroup',
  request: v.strictObject({ name: v.optional(GroupName), color: v.optional(v.picklist(swatches)) }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Opens a new tab at the end of the group of the popover of a group, ends the group, whose tabs
 * stay, or closes its tabs, which can open again as a group; the popover closes.
 */
export const GroupAction = defineRequest({
  channel: 'overlay.groupAction',
  request: v.strictObject({ action: v.picklist(['newTab', 'ungroup', 'close']) }),
  response: v.null(),
  capability: 'overlay',
});

/** Opens a suggestion of the address bar that was clicked, by its place in the list. */
export const ChooseSuggestion = defineRequest({
  channel: 'overlay.chooseSuggestion',
  request: v.strictObject({ index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(7)) }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Turns the content blocker off or on for the site of the active tab, and reloads it. Site
 * information names the number of the time it opened, as its other requests do.
 */
export const ToggleSiteBlocking = defineRequest({
  channel: 'overlay.toggleSiteBlocking',
  request: v.strictObject({ id: v.optional(SiteInfoId) }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Opens a pop-up that the pop-up blocker blocked on the page of the active tab, by its address,
 * in a new tab next to the page.
 */
export const OpenBlockedPopup = defineRequest({
  channel: 'overlay.openBlockedPopup',
  request: v.strictObject({ url: v.pipe(v.string(), v.maxLength(blockedPopupLength)) }),
  response: v.null(),
  capability: 'overlay',
});

/** Lets the site of the active tab open pop-ups without a click from now on. */
export const AllowPopups = defineRequest({
  channel: 'overlay.allowPopups',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'overlay',
});

/** Opens the settings at the row of the content blocker and closes the overlay. */
export const OpenBlockerSettings = defineRequest({
  channel: 'overlay.openBlockerSettings',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Allows or blocks a permission that was decided for the site of site information, in the
 * store of its kind of window; the change applies to new requests at once, and to what the page
 * uses already once it reloads.
 */
export const SetSitePermission = defineRequest({
  channel: 'overlay.setSitePermission',
  request: v.strictObject({
    id: SiteInfoId,
    permission: SitePermissionRow.entries.name,
    allowed: v.boolean(),
  }),
  response: v.null(),
  capability: 'overlay',
});

/** Forgets every permission that was decided for the site of site information. */
export const ResetSitePermissions = defineRequest({
  channel: 'overlay.resetSitePermissions',
  request: v.strictObject({ id: SiteInfoId }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Deletes the cookies of the site of site information, and the data that its page's origin
 * keeps, such as local storage, in the session of the window.
 */
export const ClearSiteData = defineRequest({
  channel: 'overlay.clearSiteData',
  request: v.strictObject({ id: SiteInfoId }),
  response: v.null(),
  capability: 'overlay',
  ratePerSecond: 2,
});

/**
 * Turns the warning back on for the site of site information: the certificate that people
 * accepted, or the insecure address that they opened past HTTPS-First, is no longer allowed,
 * and the page loads again.
 */
export const RestoreWarnings = defineRequest({
  channel: 'overlay.restoreWarnings',
  request: v.strictObject({ id: SiteInfoId }),
  response: v.null(),
  capability: 'overlay',
  ratePerSecond: 2,
});

/** Loads the page of site information again, as after a change of its permissions. */
export const ReloadSitePage = defineRequest({
  channel: 'overlay.reloadTab',
  request: v.strictObject({ id: SiteInfoId }),
  response: v.null(),
  capability: 'overlay',
  ratePerSecond: 2,
});

/** Opens the settings at the permissions of sites and closes the overlay. */
export const OpenSiteSettings = defineRequest({
  channel: 'overlay.openSiteSettings',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'overlay',
});

/** Signs in with the user name and password of the sign-in prompt. */
export const SignIn = defineRequest({
  channel: 'overlay.signIn',
  request: v.strictObject({
    username: v.pipe(v.string(), v.maxLength(1024)),
    password: v.pipe(v.string(), v.maxLength(1024)),
  }),
  response: v.null(),
  capability: 'overlay',
});

/** Answers the question of a site for permissions; the answer is kept for the site. */
export const AnswerPermission = defineRequest({
  channel: 'overlay.answerPermission',
  request: v.strictObject({
    id: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    allow: v.boolean(),
  }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Answers the question to save a password that it names: Save or Update with the user name of
 * its field, or Not now.
 */
export const AnswerSavePassword = defineRequest({
  channel: 'overlay.answerSavePassword',
  request: v.strictObject({
    id: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    save: v.boolean(),
    username: v.pipe(v.string(), v.maxLength(1024)),
  }),
  response: v.null(),
  capability: 'overlay',
});

/** Fills a saved account of the list below a field of a sign-in form, by its place. */
export const ChoosePasswordAccount = defineRequest({
  channel: 'overlay.choosePasswordAccount',
  request: v.strictObject({
    index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(99)),
  }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Signs in with an account of the question for a security key, by its place; the question names
 * the request that it answers.
 */
export const ChooseSecurityKeyAccount = defineRequest({
  channel: 'overlay.chooseSecurityKeyAccount',
  request: v.strictObject({
    id: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(99)),
  }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * The size that the notice of a page needs in the overlay, with the room around it, as the
 * page measured it; the notice's part of the window takes that size, so that its text, which
 * ends with the way out, shows in full and the rest of the page takes the clicks.
 */
export const MeasureNotice = defineRequest({
  channel: 'overlay.noticeSize',
  request: v.strictObject({
    width: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(4096)),
    height: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(4096)),
  }),
  response: v.null(),
  capability: 'overlay',
});

/** Opens the user guide on protected video and music in a new tab, and closes the popover. */
export const LearnAboutProtectedMedia = defineRequest({
  channel: 'overlay.learnAboutProtectedMedia',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Answers the dialog of a page that the overlay shows: OK or Cancel, the text of the field of
 * `prompt()`, and whether the site may show no more dialogs in the page.
 */
export const AnswerDialog = defineRequest({
  channel: 'overlay.answerDialog',
  request: v.strictObject({
    id: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    ok: v.boolean(),
    value: v.pipe(v.string(), v.maxLength(dialogValueLimit)),
    stop: v.boolean(),
  }),
  response: v.null(),
  capability: 'overlay',
});

/** Lets the site that asked see the chosen screen or window. */
export const ShareScreen = defineRequest({
  channel: 'overlay.shareScreen',
  request: v.strictObject({ id: v.pipe(v.string(), v.maxLength(200)) }),
  response: v.null(),
  capability: 'overlay',
});

/** Pauses, resumes, cancels, opens, shows, retries or removes a download of the list. */
export const DownloadAction = defineRequest({
  channel: 'overlay.download',
  request: v.strictObject({
    id: v.pipe(v.number(), v.integer(), v.minValue(1)),
    action: v.picklist(['pause', 'resume', 'cancel', 'open', 'folder', 'retry', 'remove']),
  }),
  response: v.null(),
  capability: 'overlay',
});

/** Opens the folder that downloads go to. */
export const OpenDownloadsFolder = defineRequest({
  channel: 'overlay.openDownloadsFolder',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'overlay',
});

/** What the palette looks for: everything, the open tabs, the bookmarks or the history. */
const PaletteScope = v.picklist(['all', 'tabs', 'bookmarks', 'history']);

/**
 * A result of the palette from the browser process: an open tab with the icon of its page,
 * where it is, whether it sleeps, its group and its workspace, a bookmark, a visited page, a
 * search with the host of its search engine, or an address to open.
 */
const PaletteItem = v.variant('kind', [
  v.strictObject({
    kind: v.literal('tab'),
    title: v.pipe(v.string(), v.maxLength(1024)),
    url: v.pipe(v.string(), v.maxLength(2048)),
    favicon: v.nullable(FaviconKey),
    place: v.picklist(['current', 'window', 'other']),
    sleeping: v.boolean(),
    group: v.nullable(v.strictObject({ name: GroupName, color: v.picklist(swatches) })),
    workspace: v.nullable(
      v.strictObject({
        name: Workspace.entries.name,
        icon: v.picklist(workspaceIcons),
        color: v.picklist(swatches),
      }),
    ),
  }),
  v.strictObject({
    kind: v.picklist(['bookmark', 'history']),
    title: v.pipe(v.string(), v.maxLength(1024)),
    url: v.pipe(v.string(), v.maxLength(2048)),
  }),
  v.strictObject({
    kind: v.literal('search'),
    query: v.pipe(v.string(), v.maxLength(200)),
    host: v.pipe(v.string(), v.maxLength(253)),
  }),
  v.strictObject({ kind: v.literal('url'), url: v.pipe(v.string(), v.maxLength(2048)) }),
]);

/** A result of the palette from the browser process. */
export type PaletteItem = v.InferOutput<typeof PaletteItem>;

/**
 * Tells the palette that one of its two shortcuts was pressed while it shows: the shortcut of
 * the scope that shows closes it, the other one switches to its scope.
 */
export const PaletteShortcut = defineEvent({
  channel: 'overlay.paletteShortcut',
  payload: v.picklist(['all', 'tabs']),
  capability: 'overlay',
});

/**
 * Asks the browser process for the open tabs, bookmarks, visited pages and the address or the
 * search that match some text. The answer has a number, which a choice names, and, with the
 * first request after the palette opened, what was typed before its field was ready and
 * whether Enter was pressed then.
 */
export const QueryPalette = defineRequest({
  channel: 'overlay.paletteQuery',
  request: v.strictObject({
    session: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    scope: PaletteScope,
    text: v.pipe(v.string(), v.maxLength(200)),
  }),
  response: v.strictObject({
    answer: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    typed: v.pipe(v.string(), v.maxLength(200)),
    enter: v.boolean(),
    items: v.pipe(v.array(PaletteItem), v.maxLength(250)),
  }),
  capability: 'overlay',
  ratePerSecond: 60,
});

/** Shows another workspace in the window of the list of the workspaces, which closes. */
export const SwitchWorkspace = defineRequest({
  channel: 'overlay.switchWorkspace',
  request: v.strictObject({ id: WorkspaceId }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Makes a workspace with a name, an icon and a color, and whether it keeps its cookies and
 * sign-ins apart, which the window then shows, or renames a workspace or gives it another icon
 * or color (`id`), which never changes whether it keeps them apart. The answer is the id of the
 * workspace, or `null` when it could not be saved, such as with 20 workspaces.
 */
export const SaveWorkspace = defineRequest({
  channel: 'overlay.saveWorkspace',
  request: v.strictObject({
    id: v.optional(WorkspaceId),
    name: v.pipe(v.string(), v.maxLength(workspaceNameLimit)),
    icon: v.picklist(workspaceIcons),
    color: v.picklist(swatches),
    isolated: v.boolean(),
  }),
  response: v.nullable(WorkspaceId),
  capability: 'overlay',
});

/** Moves a workspace to another place in the list of the workspaces. */
export const MoveWorkspace = defineRequest({
  channel: 'overlay.moveWorkspace',
  request: v.strictObject({
    id: WorkspaceId,
    index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(workspaceLimit - 1)),
  }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Deletes a workspace, other than the default one: its tabs close in every window, and the
 * cookies, site data and sign-ins of one that kept them apart are deleted.
 */
export const DeleteWorkspace = defineRequest({
  channel: 'overlay.deleteWorkspace',
  request: v.strictObject({ id: WorkspaceId }),
  response: v.null(),
  capability: 'overlay',
});

/** Opens a result of an answer of the palette by its place, and closes the palette. */
export const ChoosePaletteItem = defineRequest({
  channel: 'overlay.paletteChoose',
  request: v.strictObject({
    answer: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    index: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(249)),
  }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * Runs a command of the window from the palette, and closes the palette; the browser process
 * checks again that it can run.
 */
export const RunPaletteCommand = defineRequest({
  channel: 'overlay.paletteRun',
  request: v.strictObject({ command: PaletteCommandId }),
  response: v.null(),
  capability: 'overlay',
});

/** Opens the settings at a row of the settings page, and closes the palette. */
export const OpenPaletteSetting = defineRequest({
  channel: 'overlay.paletteSetting',
  request: v.strictObject({ id: SettingsRowId }),
  response: v.null(),
  capability: 'overlay',
});

/**
 * The icon of the page of an open tab, as a `data:` address, for a tab of a window of the same
 * kind as the palette's; `null` without one.
 */
export const GetPaletteFavicon = defineRequest({
  channel: 'overlay.favicon',
  request: v.strictObject({ key: FaviconKey }),
  response: v.nullable(v.pipe(v.string(), v.startsWith('data:image/'), v.maxLength(200_000))),
  capability: 'overlay',
  ratePerSecond: 250,
});
