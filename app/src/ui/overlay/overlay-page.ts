import { switchStyles } from '../ui-kit/choice-styles.ts';
import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { repeat } from 'lit/directives/repeat.js';
import type {
  BookmarkEditor,
  CommandPalette as PaletteContent,
  GroupEditor,
  MenuPopover,
  PageDialog,
  PasswordAccounts,
  SavePasswordPrompt,
  SiteInformation,
  WorkspaceList as WorkspaceListContent,
} from '../../shared/ipc/overlay-contracts.ts';
import { dialogValueLimit } from '../../shared/page-dialogs.ts';
import type { Translator } from '../i18n/i18n.ts';
import { popoverStyles } from '../ui-kit/popover-styles.ts';
import type { PageBridge } from '../ui-kit/settings-client.ts';
import type { CommandPalette } from './command-palette.ts';
import type { GroupPopover } from './group-popover.ts';
import type { OverlayBookmark } from './overlay-bookmark.ts';
import type { OverlayMenu } from './overlay-menu.ts';
import type { SiteInfoPopover } from './site-info.ts';
import type { WorkspaceList } from './workspace-list.ts';
import { placePopover } from './placement.ts';
import { enter, leave } from './popover-motion.ts';

/** The content blocker's popover, as the browser process sends it. */
interface Shield {
  readonly kind: 'shield';
  readonly anchor: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly site: string;
  readonly blocked: number;
  readonly on: boolean;
  readonly available: boolean;
  readonly managed: boolean;
  readonly failed: boolean;
}

/** The pop-ups that the pop-up blocker blocked on the page of the active tab. */
interface Popups {
  readonly kind: 'popups';
  readonly anchor: Shield['anchor'];
  readonly site: string;
  readonly popups: readonly string[];
  readonly allowed: boolean;
}

/** The side of a split view that a question of a page shows over, in CSS pixels. */
interface Pane {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A site, or a proxy, that asks for a user name and password. */
interface Login {
  readonly kind: 'login';
  readonly host: string;
  readonly realm: string;
  readonly proxy: boolean;
  readonly secure: boolean;
  readonly pane?: Pane;
}

/** A site that asks for permissions. */
interface Permission {
  readonly kind: 'permission';
  readonly id: number;
  readonly site: string;
  readonly permissions: readonly (
    'camera' | 'microphone' | 'location' | 'notifications' | 'clipboard'
  )[];
  readonly pane?: Pane;
}

/** A site that waits for a security key, or for the choice of one of the key's accounts. */
interface SecurityKey {
  readonly kind: 'securityKey';
  readonly id: number;
  readonly site: string;
  readonly accounts: readonly { readonly name: string; readonly displayName: string }[];
  readonly pane?: Pane;
}

/** The popover of the sign of a page that asked for protected video or music. */
interface ProtectedMedia {
  readonly kind: 'protectedMedia';
  readonly anchor: Shield['anchor'];
}

/**
 * A notice at the top of a page that took the whole screen or the mouse pointer, with the
 * page's site unless its origin names none.
 */
interface Notice {
  readonly kind: 'notice';
  readonly notice: 'fullScreen' | 'pointerLock';
  readonly site?: string;
}

/** A site that wants to see a screen or a window, and what it can choose from. */
interface Screen {
  readonly kind: 'screen';
  readonly site: string;
  readonly sources: readonly {
    readonly id: string;
    readonly name: string;
    readonly screen: boolean;
    readonly thumbnail: string;
  }[];
  readonly pane?: Pane;
}

/** A download of the list, as the browser process sends it. */
interface DownloadItem {
  readonly id: number;
  readonly name: string;
  readonly state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  readonly received: number;
  readonly total: number;
  readonly paused: boolean;
  readonly exists: boolean;
}

/** The list of downloads at its button. */
interface DownloadsList {
  readonly kind: 'downloads';
  readonly anchor: Shield['anchor'];
  readonly items: readonly DownloadItem[];
}

/** The suggestions of the address bar, the one that the arrow keys reached marked. */
interface Suggestions {
  readonly kind: 'suggestions';
  readonly items: readonly {
    readonly kind: 'search' | 'url' | 'tab' | 'bookmark' | 'history';
    readonly title: string;
    readonly url: string;
  }[];
  readonly selected: number;
}

type Content =
  | Shield
  | Popups
  | Login
  | Permission
  | SecurityKey
  | SavePasswordPrompt
  | PasswordAccounts
  | ProtectedMedia
  | Notice
  | PageDialog
  | Screen
  | DownloadsList
  | Suggestions
  | MenuPopover
  | BookmarkEditor
  | PaletteContent
  | GroupEditor
  | WorkspaceListContent
  | SiteInformation;

/** What the prompt says that a site wants, for each permission. */
const wants = {
  camera: 'overlay.permission.camera',
  microphone: 'overlay.permission.microphone',
  location: 'overlay.permission.location',
  notifications: 'overlay.permission.notifications',
  clipboard: 'overlay.permission.clipboard',
} as const satisfies Record<Permission['permissions'][number], string>;

// The browser process checks every message against its contract before it sends it.
/** How long, in milliseconds, a question shows before its buttons take clicks. */
const armDelay = 500;

const isContent = (value: unknown): value is Content =>
  typeof value === 'object' &&
  value !== null &&
  'kind' in value &&
  [
    'shield',
    'popups',
    'login',
    'permission',
    'securityKey',
    'savePassword',
    'passwordAccounts',
    'protectedMedia',
    'notice',
    'dialog',
    'screen',
    'downloads',
    'suggestions',
    'menu',
    'bookmark',
    'palette',
    'group',
    'workspaces',
    'site',
  ].includes(String(value.kind));

/**
 * The kinds of content with an element of their own, which gives the focus to its first item
 * or field and handles Escape itself, such as a menu that closes its submenu first.
 */
const ownElement = new Set<Content['kind']>([
  'menu',
  'bookmark',
  'palette',
  'group',
  'workspaces',
  'site',
]);

/** The lists below a field, which leave the focus in the field and go without motion. */
const listKinds = new Set<Content['kind']>(['suggestions', 'passwordAccounts']);

/** What the buttons of a download do. */
type DownloadAction = 'pause' | 'resume' | 'cancel' | 'open' | 'folder' | 'retry' | 'remove';

/**
 * A number of bytes in the units that people read, such as `12.3 MB`.
 * @param bytes - The bytes.
 * @param language - The language of the page.
 */
function sizeText(bytes: number, language: string | undefined): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: units[unit],
    // English writes bytes in full, 79 bytes, as its short form, byte, has no plural.
    unitDisplay: unit === 0 ? 'long' : 'short',
    maximumFractionDigits: unit === 0 ? 0 : 1,
  }).format(value);
}

/**
 * The page of the overlay: it shows one popover next to the button that opened it, or a
 * question in the middle of the window. A click next to the popover or Escape closes it; the
 * browser process runs shortcuts. A popover enters and leaves with the motion of
 * `--motion-enter` and `--motion-exit`, and the page tells the browser process when one that
 * closed has left, so that the overlay leaves the window only then (ADR 0050).
 */
export class OverlayPage extends LitElement {
  static override properties = {
    content: { state: true },
    leaving: { state: true },
    chosen: { state: true },
    armed: { state: true },
    account: { state: true },
  };

  /** Styles of the page, scoped to its shadow root. */
  static override styles = [
    switchStyles,
    popoverStyles,
    css`
      :host {
        display: block;
        height: 100%;
        font: var(--font-size-ui) / 1.4 var(--font-ui);
        color: var(--text-1);
      }
      .backdrop {
        position: fixed;
        inset: 0;
      }
      /* The suggestions fill the overlay, which lies below the address bar, with room for
       their shadow: the 24 px blur of --shadow-popover, 8 px lower than the list, fades out
       within 24 px beside it and 32 px below it, as the browser process sizes the overlay
       (main/suggestions.ts). Each row is as high as the shell asked for. */
      .suggestions {
        position: fixed;
        inset: 0 24px 32px;
        margin: 0;
        padding: 0;
        overflow: hidden;
        list-style: none;
        border: 1px solid var(--line-1);
        border-radius: var(--radius-3);
        background: var(--surface-raised);
        box-shadow: var(--shadow-popover);
        animation: drop var(--motion-fast) var(--ease-out);
      }
      @keyframes drop {
        from {
          opacity: 0;
          transform: translateY(-4px);
        }
      }
      .suggestions li {
        position: relative;
        display: flex;
        align-items: center;
        gap: var(--space-2);
        height: calc(var(--control-large) + var(--space-1));
        padding: 0 var(--space-3);
        cursor: default;
      }
      .suggestions li:hover,
      .suggestions li[aria-selected='true'] {
        background: var(--surface-hover);
      }
      /* The row that the arrow keys mark, which Enter opens, also carries a bar in the accent:
         the step from the raised surface to the color under the pointer is too small to see on
         its own, and the pointer may rest on another row. */
      .suggestions li[aria-selected='true']::before {
        content: '';
        position: absolute;
        inset-block: var(--space-2);
        inset-inline-start: var(--space-1);
        width: 3px;
        border-radius: var(--radius-pill);
        background: var(--accent);
      }
      /* Forced colors take every surface away; the bar keeps the color of the system's mark. */
      @media (forced-colors: active) {
        .suggestions li[aria-selected='true']::before {
          forced-color-adjust: none;
          background: Highlight;
        }
      }
      .suggestions .kind {
        display: grid;
        flex: none;
        color: var(--text-2);
      }
      .suggestions svg {
        width: 16px;
        height: 16px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.5;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .suggestions .title {
        flex: 0 1 auto;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      /* The saved accounts below a field scroll past the rows that the browser process made
         room for. */
      .accounts {
        overflow-y: auto;
      }
      .accounts:focus-visible,
      .accounts li:focus-visible {
        outline-offset: -2px;
      }
      .suggestions .where {
        flex: 1 1 0;
        min-width: 0;
        overflow: hidden;
        color: var(--text-2);
        font-size: var(--font-size-small);
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      section {
        position: fixed;
        top: 0;
        left: 0;
        width: 288px;
        max-width: calc(100vw - 2 * var(--space-2));
        box-sizing: border-box;
        padding: var(--space-3);
        overflow-y: auto;
      }
      /* The list of downloads is wider, as its names need room. */
      section.wide {
        width: 360px;
      }
      /* What leaves the page takes no clicks and is no part of what assistive technology reads. */
      .leaving {
        pointer-events: none;
      }
      .site {
        margin: 0;
        font-size: inherit;
        font-weight: 600;
        overflow-wrap: anywhere;
      }
      .count {
        display: flex;
        align-items: baseline;
        gap: var(--space-2);
        margin: var(--space-2) 0 var(--space-3);
        color: var(--text-2);
      }
      .count strong {
        font-size: calc(var(--font-size-title) + 4px);
        font-weight: 600;
        color: var(--text-1);
      }
      .row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        padding: var(--space-2) 0;
        border-top: 1px solid var(--line-1);
      }
      .note {
        margin: var(--space-2) 0 0;
        color: var(--text-2);
      }
      .problem {
        color: var(--danger);
      }
      button {
        width: 100%;
        margin-top: var(--space-2);
        padding: var(--space-2);
        border: 1px solid var(--border-1);
        border-radius: var(--radius-1);
        background: var(--surface-2);
        color: inherit;
        font: inherit;
        text-align: start;
      }
      button:hover {
        background: var(--surface-hover);
      }
      :focus-visible {
        outline: 2px solid var(--focus-ring);
        outline-offset: 1px;
      }
      /* A question lies in the middle of the window, or of the side of a split view of its page. */
      .dialog {
        position: fixed;
        top: 96px;
        left: var(--dialog-center, 50%);
        width: 360px;
        max-width: calc(100% - 16px);
        box-sizing: border-box;
        transform: translateX(-50%);
        padding: var(--space-3);
      }
      /* A title names a site, whose host may be long and must show whole, up to its end. */
      .dialog h2 {
        margin: 0 0 var(--space-2);
        font-size: var(--font-size-larger);
        font-weight: 600;
        overflow-wrap: anywhere;
      }
      .dialog p {
        margin: 0 0 var(--space-2);
        overflow-wrap: anywhere;
      }
      .dialog label {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
        margin-top: var(--space-2);
      }
      .dialog input {
        height: var(--control-large);
        padding: 0 var(--space-2);
        border: 1px solid var(--border-1);
        border-radius: var(--radius-1);
        background: var(--surface-0);
        color: inherit;
        font: inherit;
      }
      /* The password of the question to save it shows hidden, where a field would be. */
      .secret {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
        margin-top: var(--space-2);
      }
      .secret .dots {
        display: flex;
        align-items: center;
        height: var(--control-large);
        padding: 0 var(--space-2);
        border: 1px solid var(--line-1);
        border-radius: var(--radius-1);
        color: var(--text-2);
        letter-spacing: 2px;
      }
      /* A dialog of a page lies at the top of the page, over which the overlay lies. */
      .dialog.sheet {
        top: var(--space-4);
      }
      .sheet .message {
        max-height: 40vh;
        overflow-y: auto;
        white-space: pre-wrap;
      }
      .sheet label.stop {
        flex-direction: row;
        align-items: center;
        gap: var(--space-2);
      }
      .buttons {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-2);
        margin-top: var(--space-3);
      }
      .buttons button {
        width: auto;
        margin: 0;
        text-align: center;
      }
      .buttons .primary {
        border-color: var(--accent);
      }
      .dialog ul {
        margin: 0 0 var(--space-2);
        padding: 0;
        list-style: none;
      }
      .dialog li {
        padding: 2px 0;
      }
      .buttons button:disabled {
        opacity: 0.5;
      }
      /* The moment before a question takes clicks does not dim its buttons. */
      .buttons[data-arming] button:disabled {
        opacity: 1;
      }
      /* A question takes the focus itself; its buttons show the ring once they have it. */
      .dialog:focus-visible {
        outline: none;
      }
      .downloads {
        max-height: 60vh;
        margin: var(--space-2) 0 0;
        padding: 0;
        overflow-y: auto;
        list-style: none;
      }
      .downloads li {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: var(--space-2) 0;
        border-top: 1px solid var(--line-1);
      }
      .downloads .name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .downloads progress {
        width: 100%;
        height: 4px;
        accent-color: var(--accent-secondary);
      }
      .downloads .actions {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1);
      }
      .downloads .actions button {
        width: auto;
        margin: 0;
        padding: 2px var(--space-2);
      }
      .popups {
        max-height: 40vh;
        margin: var(--space-2) 0 0;
        padding: 0;
        overflow-y: auto;
        list-style: none;
      }
      .popups li {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        padding: var(--space-1) 0;
        border-top: 1px solid var(--line-1);
      }
      .popups .address {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        color: var(--text-2);
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .popups button {
        flex: none;
        width: auto;
        margin: 0;
        padding: 2px var(--space-2);
      }
      .dialog.wide {
        width: 640px;
      }
      /* An account of a security key shows its name below the name that it shows. */
      .account {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .account .note {
        margin: 0;
      }
      /* The notice of a page that took the screen or the pointer, at the top in the middle; it
         takes no clicks. */
      .notice {
        position: fixed;
        top: var(--space-3);
        inset-inline: var(--space-3);
        width: fit-content;
        margin: 0 auto;
        padding: var(--space-2) var(--space-4);
        border-radius: var(--radius-pill);
        overflow-wrap: anywhere;
        text-align: center;
        pointer-events: none;
      }
      .sources {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(176px, 1fr));
        gap: var(--space-2);
        max-height: 50vh;
        margin: var(--space-2) 0 0;
        padding: 2px;
        overflow-y: auto;
      }
      .sources h3 {
        grid-column: 1 / -1;
        margin: var(--space-2) 0 0;
        font-size: var(--font-size-ui);
        font-weight: 600;
      }
      .source {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
        margin: 0;
        padding: var(--space-1);
        text-align: start;
      }
      .source[aria-pressed='true'] {
        border-color: var(--accent);
        outline: 1px solid var(--accent);
      }
      .source img,
      .source .blank {
        width: 100%;
        aspect-ratio: 16 / 9;
        object-fit: contain;
        border-radius: var(--radius-1);
        background: var(--surface-0);
      }
      .source span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    `,
  ];

  declare content: Content | null;
  /** What closed and leaves the page now, shown without taking clicks or the focus. */
  declare leaving: Content | null;
  /** The screen or window chosen in the picker. */
  declare chosen: string | undefined;
  /**
   * Whether the buttons of a question, or the saved accounts of a list, take clicks and keys.
   * They do a moment after the question or the list shows, as in other browsers, so the second
   * click of a double click on what was there before, or a key meant for the page, does not
   * answer this one.
   */
  declare armed: boolean;
  /** The saved account of the list that has the focus, or -1. */
  declare account: number;
  bridge: PageBridge | undefined;
  i18n: Translator | undefined;
  private stopListening: (() => void) | undefined;
  /** Whether what shows entered the page yet, which it does after it is placed. */
  private entering = false;
  /** Whether what left the page waits for its motion to begin. */
  private leaveStarts = false;
  /**
   * Counts what opened anew, such as a menu in place of another, so that each gets elements of
   * its own, which it keeps until it has left the page.
   */
  private opened = 0;
  /** The number of what shows, from {@link opened}. */
  private shownKey = 0;
  /** The number of what leaves, from {@link opened}. */
  private leavingKey = 0;
  /** The title of the page while nothing shows. */
  private readonly pageTitle = document.title;

  constructor() {
    super();
    this.content = null;
    this.leaving = null;
    this.chosen = undefined;
    this.armed = false;
    this.account = -1;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.stopListening = this.bridge?.on('overlay.changed', (content) => this.show(content));
    void this.bridge?.invoke('overlay.get', {}).then((content) => this.show(content));
    document.addEventListener('keydown', this.onKeyDown);
  }

  override disconnectedCallback(): void {
    this.stopListening?.();
    document.removeEventListener('keydown', this.onKeyDown);
    super.disconnectedCallback();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    // A menu closes its submenu first, and the bookmark's popover closes itself; what they
    // leave, as when the focus is elsewhere in the page, closes the overlay. The dialog of a
    // page gets Cancel. An input method that composes text takes Escape for itself.
    if (
      event.key === 'Escape' &&
      !event.isComposing &&
      this.content !== null &&
      !event.defaultPrevented
    ) {
      event.preventDefault();
      if (this.content.kind === 'dialog') this.answerDialog(this.content, false);
      else this.close();
    }
  };

  private show(content: unknown): void {
    const previous = this.content;
    const next = isContent(content) ? content : null;
    // What closed, or what another kind took the place of, leaves with its motion; the
    // suggestions and the saved accounts below a field go at once, as typing goes on below them.
    if (previous !== null && !listKinds.has(previous.kind) && previous.kind !== next?.kind) {
      this.leaving = previous;
      this.leavingKey = this.shownKey;
      this.leaveStarts = true;
    }
    // What opens again in place of what leaves takes its place at once, and so do these lists,
    // whose part of the window is not where the popover was.
    if (next !== null && (this.leaving?.kind === next.kind || listKinds.has(next.kind))) {
      this.leaving = null;
      this.leaveStarts = false;
    }
    // What changes as it shows, such as the downloads or the submenus of a menu, keeps its
    // elements; another kind, or another menu, opens anew.
    if (
      next !== null &&
      (previous?.kind !== next.kind ||
        (next.kind === 'menu' && previous.kind === 'menu' && !sameMenu(previous, next)) ||
        (next.kind === 'palette' &&
          previous.kind === 'palette' &&
          next.session !== previous.session) ||
        (next.kind === 'group' && previous.kind === 'group' && next.id !== previous.id) ||
        (next.kind === 'site' && previous.kind === 'site' && next.id !== previous.id) ||
        (next.kind === 'dialog' && previous.kind === 'dialog' && next.id !== previous.id))
    ) {
      this.opened += 1;
      this.shownKey = this.opened;
    }
    this.content = next;
    this.entering = next !== null && next.kind !== previous?.kind;
    document.title =
      next === null
        ? this.pageTitle
        : next.kind === 'palette'
          ? this.t(next.scope === 'tabs' ? 'palette.titleTabs' : 'palette.title')
          : next.kind === 'group'
            ? this.t('overlay.group')
            : next.kind === 'workspaces'
              ? this.t('overlay.workspaces')
              : next.kind === 'site'
                ? this.t('shell.siteInfo')
                : (nameOf(next) ?? this.pageTitle);
    if (next === null) return;
    if (next.kind === 'screen') this.chosen = undefined;
    if (next.kind === 'permission') {
      this.arm((now) => now?.kind === 'permission' && now.id === next.id);
    }
    if (next.kind === 'login' && previous?.kind !== 'login') {
      // A sign-in that opens anew counts as another one, so the moment of an earlier one does
      // not arm it.
      const shown = this.opened;
      this.arm((now) => now?.kind === 'login' && this.opened === shown);
    }
    if (
      next.kind === 'savePassword' &&
      (previous?.kind !== 'savePassword' || previous.id !== next.id)
    ) {
      this.arm((now) => now?.kind === 'savePassword' && now.id === next.id);
      // The question takes the focus itself, not its field, so that a key meant for the page,
      // such as the Enter that sent the form, changes and decides nothing.
      void this.updateComplete.then(() =>
        this.renderRoot.querySelector<HTMLElement>('.current [role="dialog"]')?.focus(),
      );
      return;
    }
    // The saved accounts below a field take a choice only a moment after they showed or moved
    // to another field. The Down arrow key in the field gives the list the focus, on none of
    // them yet: the next Down goes to the first.
    if (next.kind === 'passwordAccounts') {
      this.arm((now) => now === next);
      if (next.keyboard && (previous?.kind !== 'passwordAccounts' || !previous.keyboard)) {
        this.account = -1;
        void this.updateComplete.then(() =>
          this.renderRoot.querySelector<HTMLElement>('.current .accounts')?.focus(),
        );
      }
      if (previous?.kind !== 'passwordAccounts') this.account = -1;
      return;
    }
    if (next.kind === 'notice') void this.updateComplete.then(() => this.measureNotice(next));
    // A dialog of a page gives its field or OK the focus, as in other browsers: Enter answers it.
    if (next.kind === 'dialog' && (previous?.kind !== 'dialog' || previous.id !== next.id)) {
      void this.updateComplete.then(() => {
        const target = this.renderRoot.querySelector<HTMLElement>(
          '.current input[name="value"], .current button.primary',
        );
        target?.focus();
        if (target instanceof HTMLInputElement) target.select();
      });
      return;
    }
    // What opens takes the focus, so the keyboard reaches its first field, switch or choice. A
    // question gets it itself, not on a button, so a key meant for the page decides nothing.
    // The suggestions leave the focus in the address bar, where the typing goes on, and menus
    // and the bookmark's popover give it to their first item or field themselves.
    if (
      previous?.kind !== next.kind &&
      next.kind !== 'suggestions' &&
      next.kind !== 'notice' &&
      !ownElement.has(next.kind)
    ) {
      void this.updateComplete.then(() =>
        (
          this.renderRoot.querySelector<HTMLElement>('.current input, .current .source') ??
          this.renderRoot.querySelector<HTMLElement>('.current [role="dialog"]')
        )?.focus(),
      );
    }
  }

  protected override updated(): void {
    // Popovers lie at their buttons, inside the window; menus and the star's popover place
    // themselves.
    for (const surface of this.renderRoot.querySelectorAll<HTMLElement>('[data-anchor]')) {
      place(surface);
    }
    // A question of a page in a split view lies in the middle of its side, inside the window;
    // another one in the middle of the window.
    for (const dialog of this.renderRoot.querySelectorAll<HTMLElement>('.dialog')) {
      if (dialog.dataset['center'] === undefined) {
        dialog.style.removeProperty('--dialog-center');
        continue;
      }
      const half = dialog.offsetWidth / 2;
      const center = Number(dialog.dataset['center']);
      const inside = Math.min(
        Math.max(center, half + 8),
        Math.max(half + 8, innerWidth - half - 8),
      );
      dialog.style.setProperty('--dialog-center', `${String(Math.round(inside))}px`);
    }
    if (this.entering) {
      this.entering = false;
      const surface = this.renderRoot.querySelector<HTMLElement>('.current [data-surface]');
      if (surface !== null)
        enter(surface, surface.hasAttribute('data-above'), surface.hasAttribute('data-anchor'));
    }
    if (this.leaveStarts) {
      this.leaveStarts = false;
      void this.letLeave(this.leaving);
    }
  }

  /**
   * Lets what closed leave the page with its motion, and tells the browser process once it
   * has left and nothing showed meanwhile, so that the overlay leaves the window.
   */
  private async letLeave(leaving: Content | null): Promise<void> {
    if (leaving === null) return;
    const container = this.renderRoot.querySelector('.leaving');
    const nested = [
      ...(container?.querySelectorAll<
        | OverlayMenu
        | OverlayBookmark
        | CommandPalette
        | GroupPopover
        | WorkspaceList
        | SiteInfoPopover
      >(
        'overlay-menu, overlay-bookmark, command-palette, group-popover, workspace-list, site-info',
      ) ?? []),
    ];
    await Promise.all(nested.map((element) => element.updateComplete));
    const surfaces = [
      ...(container?.querySelectorAll<HTMLElement>('[data-surface]') ?? []),
      ...nested.flatMap((element) => element.surfaces()),
    ];
    await Promise.all(
      surfaces.map((surface) =>
        leave(surface, surface.hasAttribute('data-above'), !surface.classList.contains('dialog')),
      ),
    );
    if (this.leaving !== leaving) return;
    this.leaving = null;
    if (this.content === null) void this.bridge?.invoke('overlay.exited', {});
  }

  /**
   * Lets the buttons of a question or a sign-in take clicks once it has shown for a moment.
   * @param still - Whether what shows then is still what showed.
   */
  private arm(still: (content: Content | null) => boolean): void {
    this.armed = false;
    setTimeout(() => {
      if (still(this.content)) this.armed = true;
    }, armDelay);
  }

  /** The suggestions of the address bar, which fill the overlay below the field. */
  private renderSuggestions(content: Suggestions): TemplateResult {
    return html`<ul class="suggestions" role="listbox" aria-label=${this.t('overlay.suggestions')}>
      ${content.items.map(
        (item, index) =>
          html`<li
            role="option"
            aria-selected=${index === content.selected ? 'true' : 'false'}
            data-kind=${item.kind}
            @mousedown=${(event: MouseEvent) => event.preventDefault()}
            @click=${() => void this.bridge?.invoke('overlay.chooseSuggestion', { index })}
          >
            <span class="kind" aria-hidden="true">${suggestionIcons[item.kind]}</span>
            <span class="title"
              >${item.kind === 'search' ? item.title : item.title || item.url}</span
            >
            <span class="where"
              >${
                item.kind === 'search'
                  ? this.t('overlay.suggestion.search')
                  : item.kind === 'tab'
                    ? this.t('overlay.suggestion.tab')
                    : // An address that is its own title shows once.
                      item.url === (item.title || item.url)
                      ? nothing
                      : item.url
              }</span
            >
          </li>`,
      )}
    </ul>`;
  }

  override render(): TemplateResult {
    const { content, leaving } = this;
    // What leaves lies below what shows. Each keeps its elements from when it opened until it
    // has left the page, so that what leaves is what showed, with its open submenus and what
    // was typed into it.
    const shown = [
      ...(leaving === null ? [] : [{ item: leaving, key: this.leavingKey, leaves: true }]),
      ...(content === null ? [] : [{ item: content, key: this.shownKey, leaves: false }]),
    ];
    return html`${repeat(
      shown,
      (entry) => entry.key,
      (entry) => this.wrap(this.renderContent(entry.item, entry.leaves), entry.leaves),
    )}`;
  }

  /**
   * What shows, or what leaves the page, which takes no clicks and which assistive technology
   * does not read.
   */
  private wrap(shown: TemplateResult, leaving: boolean): TemplateResult {
    return html`<div
      class=${leaving ? 'leaving' : 'current'}
      ?inert=${leaving}
      aria-hidden=${leaving ? 'true' : nothing}
    >
      ${shown}
    </div>`;
  }

  /**
   * What a kind of content shows; the menus and the popover of the star have elements of their
   * own, which take no focus and run nothing while they leave.
   */
  private renderContent(content: Content, leaving: boolean): TemplateResult {
    if (content.kind === 'login') return this.renderLogin(content);
    if (content.kind === 'permission') return this.renderPermission(content);
    if (content.kind === 'securityKey') return this.renderSecurityKey(content);
    if (content.kind === 'savePassword') return this.renderSavePassword(content);
    // A press in the room around the saved accounts closes them, as around the suggestions.
    if (content.kind === 'passwordAccounts') {
      return html`<div class="backdrop" @mousedown=${this.close}></div>
        ${this.renderAccounts(content)}`;
    }
    if (content.kind === 'protectedMedia') return this.renderProtectedMedia(content);
    if (content.kind === 'notice') return this.renderNotice(content);
    if (content.kind === 'dialog') return this.renderDialog(content);
    if (content.kind === 'screen') return this.renderScreens(content);
    if (content.kind === 'downloads') return this.renderDownloads(content);
    if (content.kind === 'popups') return this.renderPopups(content);
    // A press in the room around the suggestions, where the page would have got it, closes
    // them, and the page gets the focus back.
    if (content.kind === 'suggestions') {
      return html`<div class="backdrop" @mousedown=${this.close}></div>
        ${this.renderSuggestions(content)}`;
    }
    if (content.kind === 'menu') {
      return html`<div class="backdrop" @click=${this.close}></div>
        <overlay-menu
          .content=${content}
          .bridge=${this.bridge}
          .i18n=${this.i18n}
          .leaving=${leaving}
        ></overlay-menu>`;
    }
    if (content.kind === 'palette') {
      return html`<div class="backdrop" @click=${this.close}></div>
        <command-palette
          .content=${content}
          .bridge=${this.bridge}
          .i18n=${this.i18n}
          .leaving=${leaving}
        ></command-palette>`;
    }
    if (content.kind === 'group') {
      return html`<div class="backdrop" @click=${this.close}></div>
        <group-popover
          .content=${content}
          .bridge=${this.bridge}
          .i18n=${this.i18n}
          .leaving=${leaving}
        ></group-popover>`;
    }
    if (content.kind === 'workspaces') {
      return html`<div class="backdrop" @click=${this.close}></div>
        <workspace-list
          .content=${content}
          .bridge=${this.bridge}
          .i18n=${this.i18n}
          .leaving=${leaving}
        ></workspace-list>`;
    }
    if (content.kind === 'site') {
      return html`<div class="backdrop" @click=${this.close}></div>
        <site-info
          .content=${content}
          .bridge=${this.bridge}
          .i18n=${this.i18n}
          .leaving=${leaving}
        ></site-info>`;
    }
    if (content.kind === 'bookmark') {
      // A click next to the popover saves the bookmark, as Done does.
      return html`<div class="backdrop" @click=${this.saveBookmark}></div>
        <overlay-bookmark
          .content=${content}
          .bridge=${this.bridge}
          .i18n=${this.i18n}
          .leaving=${leaving}
        ></overlay-bookmark>`;
    }
    return html`<div class="backdrop" @click=${this.close}></div>
      <section
        class="popover"
        role="dialog"
        aria-label=${this.t('shell.blocker')}
        data-surface
        data-anchor=${anchorText(content.anchor)}
        data-align="end"
      >
        <p class="site">${content.site}</p>
        <p class="count">
          <strong>${content.blocked}</strong><span>${this.t('overlay.blocked')}</span>
        </p>
        <label class="row">
          <span>${this.t('overlay.blockOnSite', { site: content.site })}</span>
          <input
            type="checkbox"
            role="switch"
            .checked=${live(content.on)}
            ?disabled=${!content.available || content.managed}
            @change=${this.toggle}
          />
        </label>
        ${
          content.failed
            ? html`<p class="note problem" role="alert">
                ${this.t('settings.contentBlockerFailed')}
              </p>`
            : !content.available
              ? html`<p class="note">${this.t('overlay.blockerOff')}</p>`
              : content.managed
                ? html`<p class="note">${this.t('settings.managed')}</p>`
                : nothing
        }
        <button type="button" @click=${this.openSettings}>
          ${this.t('overlay.blockerSettings')}
        </button>
      </section>`;
  }

  /** The sign-in prompt: it stays open until the user signs in or cancels. */
  private renderLogin(login: Login): TemplateResult {
    const site = { site: login.host };
    return html`<div class="backdrop"></div>
      <form
        class="dialog popover"
        role="dialog"
        aria-labelledby="login-title"
        data-surface
        data-center=${centerOf(login.pane)}
        @submit=${this.signIn}
      >
        <h2 id="login-title">${this.t('overlay.signInTitle')}</h2>
        <p>${this.t(login.proxy ? 'overlay.signInProxy' : 'overlay.signInSite', site)}</p>
        ${
          login.realm === ''
            ? nothing
            : html`<p class="note">${this.t('overlay.signInRealm', { realm: login.realm })}</p>`
        }
        ${login.secure ? nothing : html`<p class="note problem">${this.t('overlay.signInInsecure')}</p>`}
        <label>
          <span>${this.t('overlay.username')}</span>
          <input name="username" autocomplete="username" spellcheck="false" maxlength="1024" />
        </label>
        <label>
          <span>${this.t('overlay.password')}</span>
          <input name="password" type="password" autocomplete="current-password" maxlength="1024" />
        </label>
        <div class="buttons" ?data-arming=${!this.armed}>
          <button type="button" @click=${this.close}>${this.t('overlay.cancel')}</button>
          <button type="submit" class="primary" ?disabled=${!this.armed}>
            ${this.t('overlay.signIn')}
          </button>
        </div>
      </form>`;
  }

  /**
   * The question of a site for permissions: it stays open until it is answered or closed, also
   * with a click next to it.
   */
  private renderPermission(question: Permission): TemplateResult {
    return html`<div class="backdrop" @click=${this.close}></div>
      <section
        class="dialog popover"
        role="dialog"
        tabindex="-1"
        aria-labelledby="permission-title"
        data-surface
        data-center=${centerOf(question.pane)}
      >
        <h2 id="permission-title">${this.t('overlay.permissionTitle', { site: question.site })}</h2>
        <ul>
          ${question.permissions.map((name) => html`<li>${this.t(wants[name])}</li>`)}
        </ul>
        <p class="note">${this.t('overlay.permissionNote')}</p>
        <div class="buttons" ?data-arming=${!this.armed}>
          <button
            type="button"
            ?disabled=${!this.armed}
            @click=${() => this.answer(question.id, false)}
          >
            ${this.t('overlay.block')}
          </button>
          <button
            type="button"
            class="primary"
            ?disabled=${!this.armed}
            @click=${() => this.answer(question.id, true)}
          >
            ${this.t('overlay.allow')}
          </button>
        </div>
      </section>`;
  }

  /**
   * The question of a site that waits for a security key: it asks for the key, or for one of its
   * accounts, until the key answers, the person chooses an account or cancels, also with a click
   * next to it.
   */
  private renderSecurityKey(question: SecurityKey): TemplateResult {
    const site = { site: question.site };
    const choosing = question.accounts.length > 0;
    return html`<div class="backdrop" @click=${this.close}></div>
      <section
        class="dialog popover"
        role="dialog"
        tabindex="-1"
        aria-labelledby="security-key-title"
        data-surface
        data-center=${centerOf(question.pane)}
      >
        <h2 id="security-key-title">
          ${this.t(choosing ? 'overlay.securityKeyAccounts' : 'overlay.securityKeyTitle', site)}
        </h2>
        ${
          choosing
            ? html`<ul>
                ${question.accounts.map(
                  (account, index) =>
                    html`<li>
                      <button
                        type="button"
                        class="account"
                        @click=${() => this.chooseAccount(question.id, index)}
                      >
                        <span>${account.displayName || account.name}</span>
                        ${
                          account.displayName !== '' && account.name !== ''
                            ? html`<span class="note">${account.name}</span>`
                            : nothing
                        }
                      </button>
                    </li>`,
                )}
              </ul>`
            : html`<p>${this.t('overlay.securityKeyNote')}</p>`
        }
        <div class="buttons">
          <button type="button" @click=${this.close}>${this.t('overlay.cancel')}</button>
        </div>
      </section>`;
  }

  /**
   * The question to save the password of a sign-in, or to update the saved one: the user name
   * can be changed, the password shows hidden, as the browser process keeps it. A click next to
   * the question closes it, as Not now does.
   */
  private renderSavePassword(question: SavePasswordPrompt): TemplateResult {
    const site = { site: question.site };
    return html`<div class="backdrop" @click=${this.close}></div>
      <form
        class="dialog popover save-password"
        role="dialog"
        tabindex="-1"
        aria-labelledby="save-password-title"
        aria-describedby="save-password-note"
        data-surface
        data-center=${centerOf(question.pane)}
        @submit=${(event: SubmitEvent) => {
          // The page cannot submit forms; the browser process gets the answer instead.
          event.preventDefault();
          if (this.armed) this.answerSavePassword(question, true);
        }}
      >
        <h2 id="save-password-title">
          ${this.t(question.update ? 'overlay.updatePasswordTitle' : 'overlay.savePasswordTitle', site)}
        </h2>
        <label>
          <span>${this.t('overlay.username')}</span>
          <input
            name="username"
            autocomplete="off"
            spellcheck="false"
            maxlength="1024"
            .value=${question.username}
          />
        </label>
        <div class="secret">
          <span>${this.t('overlay.password')}</span>
          <span class="dots" role="img" aria-label=${this.t('overlay.passwordHidden')}
            >••••••••</span
          >
        </div>
        <p class="note" id="save-password-note">${this.t('overlay.savePasswordNote')}</p>
        <div class="buttons" ?data-arming=${!this.armed}>
          <button type="button" @click=${() => this.answerSavePassword(question, false)}>
            ${this.t('overlay.notNow')}
          </button>
          <button type="submit" class="primary" ?disabled=${!this.armed}>
            ${this.t(question.update ? 'overlay.updatePassword' : 'passwords.save')}
          </button>
        </div>
      </form>`;
  }

  /**
   * The saved accounts of a site below a field of its sign-in form, which fill in the one that
   * is clicked, or chosen with the arrow keys and Enter once the keyboard gave the list the focus,
   * from a moment after the list showed.
   */
  private renderAccounts(content: PasswordAccounts): TemplateResult {
    return html`<ul
      class="suggestions accounts"
      role="listbox"
      tabindex="-1"
      aria-label=${this.t('overlay.passwordAccounts', { site: content.site })}
      @keydown=${this.onAccountKey}
    >
      ${content.accounts.map(
        (username, index) =>
          html`<li
            role="option"
            tabindex="-1"
            aria-selected=${index === this.account ? 'true' : 'false'}
            aria-disabled=${this.armed ? 'false' : 'true'}
            @mousedown=${(event: MouseEvent) => event.preventDefault()}
            @focus=${() => (this.account = index)}
            @click=${() => {
              if (this.armed) this.chooseSavedAccount(index);
            }}
          >
            <span class="kind" aria-hidden="true">${keyIcon}</span>
            <span class="title">${username === '' ? this.t('passwords.noUser') : username}</span>
          </li>`,
      )}
    </ul>`;
  }

  /** Moves the focus to a saved account of the list, as the arrow keys do. */
  private focusAccount(index: number): void {
    const options = this.renderRoot.querySelectorAll<HTMLElement>('.current .accounts li');
    options[Math.min(Math.max(index, 0), options.length - 1)]?.focus();
  }

  /**
   * The arrow keys, Home and End move through the saved accounts; Enter fills the one that has
   * the focus, once the list takes a choice. Space, which scrolls pages, chooses nothing.
   */
  private readonly onAccountKey = (event: KeyboardEvent): void => {
    const last = this.content?.kind === 'passwordAccounts' ? this.content.accounts.length - 1 : -1;
    const at = this.account;
    const next =
      event.key === 'ArrowDown'
        ? (at + 1) % (last + 1)
        : event.key === 'ArrowUp'
          ? at <= 0
            ? last
            : at - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : undefined;
    if (next !== undefined && last >= 0) {
      event.preventDefault();
      this.focusAccount(next);
    } else if (event.key === 'Enter' && at >= 0) {
      event.preventDefault();
      if (this.armed) this.chooseSavedAccount(at);
    }
  };

  /** Why the page cannot play its protected video or music, at the sign in the address bar. */
  private renderProtectedMedia(popover: ProtectedMedia): TemplateResult {
    return html`<div class="backdrop" @click=${this.close}></div>
      <section
        class="popover"
        role="dialog"
        aria-labelledby="protected-media-title"
        data-surface
        data-anchor=${anchorText(popover.anchor)}
        data-align="end"
      >
        <p class="site" id="protected-media-title">${this.t('overlay.protectedMediaTitle')}</p>
        <p class="note">${this.t('overlay.protectedMediaNote')}</p>
        <button type="button" @click=${this.learnAboutProtectedMedia}>
          ${this.t('overlay.learnMore')}
        </button>
      </section>`;
  }

  /**
   * The notice of a page that took the whole screen or the mouse pointer, at the top of the
   * window for a moment. It takes no focus; a screen reader reads it once.
   */
  private renderNotice(notice: Notice): TemplateResult {
    const full = notice.notice === 'fullScreen';
    const text =
      notice.site === undefined
        ? this.t(full ? 'overlay.fullScreenNoticePage' : 'overlay.pointerLockNoticePage')
        : this.t(full ? 'overlay.fullScreenNotice' : 'overlay.pointerLockNotice', {
            site: notice.site,
          });
    return html`<p class="notice popover" role="status" data-surface>${text}</p>`;
  }

  /**
   * Tells the browser process how much room the notice needs, with the room around it, so
   * that its part of the window shows all of its text and no more. The size of its layout
   * counts, not that of its motion.
   */
  private measureNotice(notice: Notice): void {
    const element = this.renderRoot.querySelector<HTMLElement>('.current .notice');
    if (this.content !== notice || element === null) return;
    const room = element.offsetTop;
    void this.bridge?.invoke('overlay.noticeSize', {
      width: Math.min(4096, Math.ceil(element.offsetWidth + 2 * room) + 2),
      height: Math.min(4096, Math.ceil(element.offsetHeight + 2 * room)),
    });
  }

  /**
   * A dialog of a page, at the top of the page: OK answers it, Cancel and Escape refuse it, and a
   * click next to it answers nothing. From the second dialog of a site in the page on, it offers to
   * stop the site's dialogs.
   */
  private renderDialog(dialog: PageDialog): TemplateResult {
    const site = { site: dialog.site };
    const title =
      dialog.site === ''
        ? this.t(dialog.embedded ? 'overlay.dialogEmbeddedPage' : 'overlay.dialogPage')
        : this.t(dialog.embedded ? 'overlay.dialogEmbeddedSite' : 'overlay.dialogSite', site);
    return html`<div class="backdrop"></div>
      <form
        class="dialog sheet popover"
        role="alertdialog"
        aria-labelledby="dialog-title"
        aria-describedby="dialog-message"
        data-surface
        @submit=${(event: SubmitEvent) => {
          // The page cannot submit forms; the browser process gets the answer instead.
          event.preventDefault();
          this.answerDialog(dialog, true);
        }}
      >
        <h2 id="dialog-title">${title}</h2>
        <p id="dialog-message" class="message">${dialog.message}</p>
        ${
          dialog.type === 'prompt'
            ? html`<input
                name="value"
                aria-labelledby="dialog-message"
                spellcheck="false"
                maxlength=${dialogValueLimit}
                .value=${dialog.value}
              />`
            : nothing
        }
        ${
          dialog.stop
            ? html`<label class="stop">
                <input type="checkbox" name="stop" />
                <span>${this.t('overlay.dialogStop')}</span>
              </label>`
            : nothing
        }
        <div class="buttons">
          ${
            dialog.type === 'alert'
              ? nothing
              : html`<button type="button" @click=${() => this.answerDialog(dialog, false)}>
                  ${this.t('overlay.cancel')}
                </button>`
          }
          <button type="submit" class="primary">${this.t('overlay.ok')}</button>
        </div>
      </form>`;
  }

  /** The screens and windows that a site may see, as pictures with their names. */
  private renderScreens(picker: Screen): TemplateResult {
    const group = (screens: boolean): TemplateResult | typeof nothing => {
      const sources = picker.sources.filter((source) => source.screen === screens);
      if (sources.length === 0) return nothing;
      return html`<h3>${this.t(screens ? 'overlay.shareScreens' : 'overlay.shareWindows')}</h3>
        ${sources.map(
          (source) =>
            html`<button
              type="button"
              class="source"
              aria-pressed=${String(this.chosen === source.id)}
              @click=${() => (this.chosen = source.id)}
              @dblclick=${() => this.share(source.id)}
            >
              ${
                source.thumbnail === ''
                  ? html`<span class="blank"></span>`
                  : html`<img src=${source.thumbnail} alt="" />`
              }
              <span>${source.name}</span>
            </button>`,
        )}`;
    };
    return html`<div class="backdrop"></div>
      <section
        class="dialog wide popover"
        role="dialog"
        aria-labelledby="share-title"
        data-surface
        data-center=${centerOf(picker.pane)}
      >
        <h2 id="share-title">${this.t('overlay.shareTitle', { site: picker.site })}</h2>
        <div class="sources">${group(true)} ${group(false)}</div>
        <div class="buttons">
          <button type="button" @click=${this.close}>${this.t('overlay.cancel')}</button>
          <button
            type="button"
            class="primary"
            ?disabled=${this.chosen === undefined}
            @click=${() => this.chosen !== undefined && this.share(this.chosen)}
          >
            ${this.t('overlay.share')}
          </button>
        </div>
      </section>`;
  }

  /** The list of downloads, newest first, with what each one allows. */
  private renderDownloads(list: DownloadsList): TemplateResult {
    return html`<div class="backdrop" @click=${this.close}></div>
      <section
        class="popover wide"
        role="dialog"
        aria-labelledby="downloads-title"
        data-surface
        data-anchor=${anchorText(list.anchor)}
        data-align="end"
      >
        <h2 id="downloads-title" class="site">${this.t('overlay.downloads')}</h2>
        ${
          list.items.length === 0
            ? html`<p class="note">${this.t('overlay.downloadsNone')}</p>`
            : html`<ul class="downloads">
                ${list.items.map((item) => this.renderDownload(item))}
              </ul>`
        }
        <button type="button" @click=${this.openDownloadsFolder}>
          ${this.t('overlay.downloadsFolder')}
        </button>
      </section>`;
  }

  /**
   * The popover of the pop-up blocker: the windows that the page opened without a click, each
   * of which opens in a tab, and the choice to let the site open pop-ups from now on.
   */
  private renderPopups(content: Popups): TemplateResult {
    const site = { site: content.site };
    return html`<div class="backdrop" @click=${this.close}></div>
      <section
        class="popover wide"
        role="dialog"
        aria-labelledby="popups-title"
        data-surface
        data-anchor=${anchorText(content.anchor)}
        data-align="end"
      >
        <h2 id="popups-title" class="site">${this.t('overlay.popups')}</h2>
        ${
          // Addresses too long for the list only count.
          content.popups.length === 0
            ? html`<p class="note">${this.t('overlay.popupsUnlisted')}</p>`
            : html`<p class="note">${this.t('overlay.popupsNote')}</p>
                <ul class="popups">
                  ${content.popups.map(
                    (url) =>
                      html`<li>
                        <span class="address" title=${url}>${url}</span>
                        <button
                          type="button"
                          aria-label=${this.t('overlay.popupOpenFor', { url })}
                          @click=${() =>
                            void this.bridge?.invoke('overlay.openBlockedPopup', { url })}
                        >
                          ${this.t('overlay.popupOpen')}
                        </button>
                      </li>`,
                  )}
                </ul>`
        }
        ${
          content.allowed
            ? html`<p class="note" role="status">${this.t('overlay.popupsAllowed', site)}</p>`
            : html`<button
                type="button"
                @click=${() => void this.bridge?.invoke('overlay.allowPopups', {})}
              >
                ${this.t('overlay.popupsAllow', site)}
              </button>`
        }
      </section>`;
  }

  private renderDownload(item: DownloadItem): TemplateResult {
    const running = item.state === 'progressing';
    const action = (name: DownloadAction, label: Parameters<Translator['t']>[0]) =>
      html`<button
        type="button"
        aria-label=${this.t('overlay.downloadActionFor', { action: this.t(label), name: item.name })}
        @click=${() => void this.bridge?.invoke('overlay.download', { id: item.id, action: name })}
      >
        ${this.t(label)}
      </button>`;
    return html`<li>
      <span class="name" title=${item.name}>${item.name}</span>
      <span class="note">${this.downloadStatus(item)}</span>
      ${
        running
          ? html`<progress
              max=${item.total > 0 ? item.total : nothing}
              value=${item.total > 0 ? item.received : nothing}
            ></progress>`
          : nothing
      }
      <span class="actions">
        ${
          running
            ? html`${
                item.paused
                  ? action('resume', 'overlay.downloadResume')
                  : action('pause', 'overlay.downloadPause')
              }
              ${action('cancel', 'overlay.downloadCancel')}`
            : html`${
                item.state === 'completed' && item.exists
                  ? html`${action('open', 'overlay.downloadOpen')}
                    ${action('folder', 'overlay.downloadShow')}`
                  : item.state === 'completed'
                    ? nothing
                    : action('retry', 'overlay.downloadRetry')
              }
              ${action('remove', 'overlay.downloadRemove')}`
        }
      </span>
    </li>`;
  }

  /** Where a download stands, in words and bytes. */
  private downloadStatus(item: DownloadItem): string {
    const language = this.i18n?.language;
    const received = sizeText(item.received, language);
    const progress =
      item.total > 0
        ? this.t('overlay.downloadProgress', { received, total: sizeText(item.total, language) })
        : received;
    if (item.state === 'progressing') {
      return item.paused ? `${this.t('overlay.downloadPaused')}, ${progress}` : progress;
    }
    if (item.state === 'completed') {
      return item.exists
        ? sizeText(Math.max(item.total, item.received), language)
        : this.t('overlay.downloadDeleted');
    }
    return this.t(
      item.state === 'cancelled' ? 'overlay.downloadCanceled' : 'overlay.downloadFailed',
    );
  }

  private readonly openDownloadsFolder = (): void => {
    void this.bridge?.invoke('overlay.openDownloadsFolder', {});
  };

  private answer(id: number, allow: boolean): void {
    void this.bridge?.invoke('overlay.answerPermission', { id, allow });
  }

  private chooseAccount(id: number, index: number): void {
    void this.bridge?.invoke('overlay.chooseSecurityKeyAccount', { id, index });
  }

  private chooseSavedAccount(index: number): void {
    void this.bridge?.invoke('overlay.choosePasswordAccount', { index });
  }

  /** Answers the question to save a password, with the user name of its field. */
  private answerSavePassword(question: SavePasswordPrompt, save: boolean): void {
    const form = this.renderRoot.querySelector<HTMLFormElement>('.current form.save-password');
    const field = form?.elements.namedItem('username');
    void this.bridge?.invoke('overlay.answerSavePassword', {
      id: question.id,
      save,
      username: field instanceof HTMLInputElement ? field.value.slice(0, 1024) : question.username,
    });
  }

  /** Answers the dialog of a page with what its form holds. */
  private answerDialog(dialog: PageDialog, ok: boolean): void {
    const form = this.renderRoot.querySelector<HTMLFormElement>('.current form.sheet');
    const field = form?.elements.namedItem('value');
    const stop = form?.elements.namedItem('stop');
    void this.bridge?.invoke('overlay.answerDialog', {
      id: dialog.id,
      ok,
      value: ok && field instanceof HTMLInputElement ? field.value.slice(0, dialogValueLimit) : '',
      stop: stop instanceof HTMLInputElement && stop.checked,
    });
  }

  private share(id: string): void {
    void this.bridge?.invoke('overlay.shareScreen', { id });
  }

  private readonly signIn = (event: SubmitEvent): void => {
    // The page cannot submit forms; the browser process gets the values instead.
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement) || !this.armed) return;
    const value = (name: string): string => {
      const field = form.elements.namedItem(name);
      return field instanceof HTMLInputElement ? field.value : '';
    };
    void this.bridge?.invoke('overlay.signIn', {
      username: value('username'),
      password: value('password'),
    });
  };

  private readonly learnAboutProtectedMedia = (): void => {
    void this.bridge?.invoke('overlay.learnAboutProtectedMedia', {});
  };

  private readonly close = (): void => {
    void this.bridge?.invoke('overlay.close', {});
  };

  /** Saves the bookmark of the star's popover, for a click next to it. */
  private readonly saveBookmark = (): void => {
    this.renderRoot.querySelector<OverlayBookmark>('.current overlay-bookmark')?.save();
  };

  private readonly toggle = (): void => {
    void this.bridge?.invoke('overlay.toggleSiteBlocking', {});
  };

  private readonly openSettings = (): void => {
    void this.bridge?.invoke('overlay.openBlockerSettings', {});
  };

  private t(
    key: Parameters<Translator['t']>[0],
    params?: Readonly<Record<string, string>>,
  ): string {
    return this.i18n?.t(key, params) ?? key;
  }
}

/** The rectangle of a button, as a surface keeps it to be placed at the button. */
function anchorText(anchor: Shield['anchor']): string {
  return `${anchor.x},${anchor.y},${anchor.width},${anchor.height}`;
}

/**
 * Puts a popover at its button: below it, or above it without room below, lined up with the
 * edge that the surface names, and inside the window.
 * @param surface - The surface, which names its button and the edge.
 */
function place(surface: HTMLElement): void {
  const [x = 0, y = 0, width = 0, height = 0] = (surface.dataset['anchor'] ?? '')
    .split(',')
    .map(Number);
  const align = surface.dataset['align'] === 'end' ? 'end' : 'auto';
  const placement = placePopover(
    { x, y, width, height },
    { width: surface.offsetWidth, height: surface.scrollHeight },
    { width: innerWidth, height: innerHeight },
    { align },
  );
  surface.style.left = `${placement.x}px`;
  surface.style.top = `${placement.y}px`;
  surface.style.maxHeight = `${placement.maxHeight}px`;
  surface.toggleAttribute('data-above', placement.above);
}

/** Whether a menu that comes is the one that shows, with its submenus changed or updated. */
function sameMenu(a: MenuPopover, b: MenuPopover): boolean {
  return (
    a.levels[0]?.label === b.levels[0]?.label &&
    a.anchor.x === b.anchor.x &&
    a.anchor.y === b.anchor.y &&
    a.anchor.width === b.anchor.width &&
    a.anchor.height === b.anchor.height
  );
}

/**
 * The name of a menu, which the page takes as its title, so that a screen reader names the
 * view when the menu takes the focus; `undefined` for other content. The command palette
 * names the page after itself in the same way.
 */
function nameOf(content: Content): string | undefined {
  if (content.kind !== 'menu') return undefined;
  const label = content.levels[0]?.label ?? '';
  return content.mac ? label : label.replace(/&(&?)/g, '$1');
}

/** Icons of the kinds of suggestions, drawn after Lucide (ISC license). */
const suggestionIcons = {
  search: html`<svg viewBox="0 0 24 24">
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </svg>`,
  url: html`<svg viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="10" />
    <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20" />
  </svg>`,
  tab: html`<svg viewBox="0 0 24 24">
    <rect width="18" height="18" x="3" y="3" rx="2" />
    <path d="M3 9h18" />
  </svg>`,
  bookmark: html`<svg viewBox="0 0 24 24">
    <path
      d="M11.5 2.3a.5.5 0 0 1 1 0l2.3 4.7a2.1 2.1 0 0 0 1.6 1.2l5.2.7a.5.5 0 0 1 .3.9l-3.8 3.7a2.1 2.1 0 0 0-.6 1.9l.9 5.1a.5.5 0 0 1-.8.6l-4.6-2.4a2.1 2.1 0 0 0-2 0L6.4 21a.5.5 0 0 1-.8-.6l.9-5.1a2.1 2.1 0 0 0-.6-1.9L2.2 9.8a.5.5 0 0 1 .3-.9l5.1-.7a2.1 2.1 0 0 0 1.6-1.2z"
    />
  </svg>`,
  history: html`<svg viewBox="0 0 24 24">
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5M12 7v5l4 2" />
  </svg>`,
};

/** The icon of a saved account, drawn after Lucide's key-round (ISC license). */
const keyIcon = html`<svg viewBox="0 0 24 24">
  <path
    d="M2.6 17.4a2 2 0 0 0-.6 1.4V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.2a2 2 0 0 0 1.4-.6l.8-.8a6.5 6.5 0 1 0-4-4z"
  />
  <circle cx="16.5" cy="7.5" r=".5" />
</svg>`;

/**
 * The middle of the side of a split view that a question shows over, or nothing for a question
 * in the middle of the window.
 * @param pane - The side, in CSS pixels.
 */
function centerOf(pane: Pane | undefined): string | typeof nothing {
  return pane === undefined ? nothing : String(Math.round(pane.x + pane.width / 2));
}
