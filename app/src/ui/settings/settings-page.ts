import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { repeat } from 'lit/directives/repeat.js';
import { bangs } from '../../shared/bangs.ts';
import { searchEngines, type CustomSearchEngine } from '../../shared/search-engines.ts';
import { matchesAll, searchWords } from '../../shared/search-text.ts';
import { areSecureDnsTemplates, secureDnsProviders } from '../../shared/secure-dns.ts';
import { contrastRatio, formatRatio, hexFromOklch, parseColor } from '../../shared/color.ts';
import {
  builtInThemes,
  isThemeId,
  paletteTokens,
  themeIds,
  type CustomTheme,
  type PaletteToken,
  type ThemeId,
} from '../../shared/themes.ts';
import { displayShortcut, windowCommands, type WindowCommand } from '../../shared/shortcuts.ts';
import { toolbarItems, type ToolbarItem } from '../../shared/layout.ts';
import {
  layoutKeys,
  layoutPresetIds,
  lockedPresets,
  presetOf,
  type LayoutPresetId,
} from '../../shared/layout-presets.ts';
import { sleepAfterChoices } from '../../shared/tab-sleep.ts';
import { webTextSizes } from '../../shared/web-text-sizes.ts';
import { zoomFactors } from '../../shared/zoom.ts';
import { catalogs, isMessageKey, type MessageKey, type Translator } from '../i18n/i18n.ts';
import { choiceStyles, switchStyles } from '../ui-kit/choice-styles.ts';
import { keyNamesOf } from '../ui-kit/key-names.ts';
import { layoutPreview, layoutPreviewStyles } from '../ui-kit/layout-previews.ts';
import { lockIcon, lockStyles } from '../ui-kit/lock-icon.ts';
import {
  SettingsClient,
  paintSwatches,
  type PageBridge,
  type SettingView,
} from '../ui-kit/settings-client.ts';
import {
  choices,
  commandNameKey,
  languageName,
  settingsIndex,
  shortcutRowId,
  textOf,
  type ChoiceKey,
  type SettingsRow,
  type SettingsSection,
} from '../ui-kit/settings-index.ts';

/**
 * How far below the top of the window a heading may be for its section to be the one in view,
 * in CSS pixels. The heading after even a short section stays below it.
 */
const sectionLine = 64;

/**
 * The settings page: every setting that has a place on it, grouped in sections. Changes
 * apply at once; values that a policy sets are shown but cannot be changed.
 */
export class SettingsPage extends LitElement {
  static override properties = {
    revision: { state: true },
    searchError: { state: true },
    fontError: { state: true },
    pageError: { state: true },
    engineError: { state: true },
    tileError: { state: true },
    imageError: { state: true },
    themeMessage: { state: true },
    shortcuts: { state: true },
    recording: { state: true },
    shortcutNote: { state: true },
    dnsError: { state: true },
    customDns: { state: true },
    dataCleared: { state: true },
    homeError: { state: true },
    webFontError: { state: true },
    customSearch: { state: true },
    blockerFailed: { state: true },
    siteError: { state: true },
    query: { state: true },
    current: { state: true },
    changedOnly: { state: true },
    message: { state: true },
  };

  /** Styles of the page, scoped to its shadow root. */
  static override styles = [
    choiceStyles,
    switchStyles,
    layoutPreviewStyles,
    lockStyles,
    css`
      :host {
        display: grid;
        grid-template-columns: 176px minmax(0, 720px);
        justify-content: center;
        column-gap: var(--space-6);
        box-sizing: border-box;
        padding: var(--space-3) var(--space-3) var(--space-7);
      }
      nav {
        position: sticky;
        top: var(--space-3);
        align-self: start;
        display: flex;
        flex-direction: column;
        gap: 2px;
        margin-top: 112px;
      }
      /* A link moves the focus to a heading; it needs no frame there. */
      h2:focus {
        outline: none;
      }
      /* A long name wraps onto a second line inside its button. */
      nav button {
        height: auto;
        min-height: var(--control-large);
        padding-block: var(--space-1);
        border: none;
        background: none;
        color: var(--text-2);
        text-align: start;
      }
      nav button[aria-current='true'] {
        background: var(--surface-hover);
        color: var(--text-1);
        font-weight: 600;
      }
      @media (max-width: 760px) {
        :host {
          grid-template-columns: minmax(0, 1fr);
        }
        nav {
          display: none;
        }
      }
      input[type='search'] {
        width: 100%;
        box-sizing: border-box;
        height: var(--control-large);
        padding: 0 var(--space-2);
        border: 1px solid var(--border-1);
        border-radius: var(--radius-1);
        background: var(--surface-0);
        color: var(--text-1);
        font: inherit;
      }
      .empty {
        margin: var(--space-3) 0;
        color: var(--text-2);
      }
      .slot + .slot {
        border-top: 1px solid var(--line-1);
      }
      .slot {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
      }
      .slot > :not(.reset) {
        grid-column: 1;
      }
      .slot > .reset {
        grid-column: 2;
        grid-row: 1;
        margin-right: var(--space-3);
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        margin: var(--space-2) 0 0;
      }
      .actions button[aria-pressed='true'] {
        border-color: var(--accent);
        color: var(--accent);
      }
      .message {
        margin: var(--space-2) 0 0;
        color: var(--text-2);
      }
      .fonts {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--space-2) var(--space-3);
      }
      .font {
        display: grid;
        gap: var(--space-1);
        color: var(--text-2);
        font-size: var(--font-size-small);
      }
      .font input {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
      }
      .path {
        overflow-wrap: anywhere;
      }
      .toolbar-items li {
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .toolbar-items .buttons {
        display: flex;
        gap: var(--space-1);
      }
      .keyword {
        color: var(--text-2);
        font-family: ui-monospace, monospace;
        font-size: var(--font-size-small);
      }
      .engines li {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(8em, auto) 6em;
        align-items: center;
        gap: var(--space-2);
      }
      .engines li button {
        justify-self: end;
      }
      /* The layout presets: a card for each, with a small window and a line about it. */
      .layout-cards {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
        gap: var(--space-2);
      }
      .layout-card {
        position: relative;
        display: grid;
        align-content: start;
        gap: var(--space-1);
        padding: var(--space-1);
        border: 1px solid var(--border-1);
        border-radius: var(--radius-2);
        background: var(--surface-1);
      }
      .layout-card:has(input:checked) {
        border-color: var(--accent);
        box-shadow: inset 0 0 0 1px var(--accent);
      }
      .layout-card:has(input:focus-visible) {
        outline: 2px solid var(--focus-ring);
        outline-offset: 1px;
      }
      .layout-card .note {
        font-size: var(--font-size-small);
      }
      .theme-cards {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
        gap: var(--space-2);
      }
      .theme-card {
        position: relative;
        display: grid;
        gap: var(--space-1);
        padding: var(--space-1);
        border: 1px solid var(--border-1);
        border-radius: var(--radius-2);
        background: var(--surface-1);
        font-size: var(--font-size-small);
      }
      .theme-card:has(input:checked) {
        border-color: var(--accent);
        box-shadow: inset 0 0 0 1px var(--accent);
      }
      .theme-card:has(input:focus-visible) {
        outline: 2px solid var(--focus-ring);
        outline-offset: 1px;
      }
      .theme-card svg {
        width: 100%;
        height: auto;
        border-radius: var(--radius-1);
      }
      .theme-card .page {
        fill: var(--light-surface-0);
      }
      .theme-card .bar {
        fill: var(--light-surface-2);
      }
      .theme-card .line {
        fill: var(--light-text-1);
      }
      .theme-card .second {
        fill: var(--light-text-2);
      }
      .theme-card .accent {
        fill: var(--accent);
      }
      @media (prefers-color-scheme: dark) {
        .theme-card .page {
          fill: var(--dark-surface-0);
        }
        .theme-card .bar {
          fill: var(--dark-surface-2);
        }
        .theme-card .line {
          fill: var(--dark-text-1);
        }
        .theme-card .second {
          fill: var(--dark-text-2);
        }
      }
      .theme-colors {
        border-collapse: collapse;
      }
      .theme-colors th,
      .theme-colors td {
        padding: var(--space-1) var(--space-2);
        text-align: left;
        font-weight: normal;
      }
      .custom-theme .buttons {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        align-items: center;
      }
      .custom-theme .from {
        display: flex;
        gap: var(--space-2);
        align-items: center;
      }
      .background-color {
        display: flex;
        gap: var(--space-2);
        align-items: center;
      }
      .shortcut .label {
        flex: 1;
      }
      .shortcut .keys {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1);
        justify-content: flex-end;
      }
      .shortcut kbd {
        font: inherit;
        font-size: var(--font-size-small);
        padding: 0 var(--space-1);
        border: 1px solid var(--border);
        border-radius: var(--radius-1);
        background: var(--surface-2);
      }
      #clear-data form {
        display: grid;
        gap: var(--space-2);
      }
      #clear-data h3 {
        margin: 0;
        font-size: var(--font-size-large);
      }
      #clear-data .field {
        display: grid;
        gap: var(--space-1);
      }
      #clear-data .check {
        display: flex;
        align-items: center;
        gap: var(--space-2);
      }
      .add-tile {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto;
        gap: var(--space-2);
      }
      .add-tile input {
        min-width: 0;
      }
      .add-engine {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 0.6fr) minmax(0, 2fr) auto;
        gap: var(--space-2);
      }
      .add-engine input {
        min-width: 0;
      }
      .bangs {
        padding: 0 var(--space-3) var(--space-2);
        color: var(--text-2);
      }
      .bangs ul {
        columns: 2;
        margin: var(--space-2) 0 0;
        padding: 0;
        list-style: none;
      }
      /* The hint stays in view at the bottom while the page scrolls. */
      .restart {
        position: sticky;
        bottom: var(--space-3);
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        margin: var(--space-3) 0 0;
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--line-1);
        border-radius: var(--radius-2);
        background: var(--surface-raised);
      }
      dialog {
        max-width: 420px;
        border: 1px solid var(--line-1);
        border-radius: var(--radius-2);
        background: var(--surface-raised);
        color: var(--text-1);
      }
      dialog::backdrop {
        background: rgb(0 0 0 / 30%);
      }
      dialog .buttons {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-2);
      }
      dialog .primary,
      .restart .primary {
        border-color: var(--accent);
        background: var(--accent);
        color: var(--on-accent, #fff);
      }
      h1 {
        margin: var(--space-5) 0 var(--space-4);
        font-size: var(--font-size-title);
        line-height: var(--line-height-title);
        font-weight: 600;
      }
      h2 {
        margin: var(--space-5) 0 var(--space-2);
        font-size: var(--font-size-large);
        line-height: var(--line-height-large);
        font-weight: 600;
        color: var(--text-2);
      }
      .intro {
        margin: 0 0 var(--space-3);
        color: var(--text-2);
      }
      section {
        border: 1px solid var(--line-1);
        border-radius: var(--radius-2);
        background: var(--surface-1);
      }
      .row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-3);
        min-height: var(--row-height);
        padding: var(--space-2) var(--space-3);
        box-sizing: border-box;
      }
      .row + .row {
        border-top: 1px solid var(--line-1);
      }
      .label {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .note {
        color: var(--text-2);
        font-size: var(--font-size-small);
        line-height: var(--line-height-ui);
      }
      .problem {
        color: var(--danger);
      }
      .error {
        color: var(--danger);
        font-size: var(--font-size-small);
        line-height: var(--line-height-ui);
      }
      select,
      input[type='url'],
      input[type='text'],
      button {
        height: var(--control-large);
        padding: 0 var(--space-2);
        border: 1px solid var(--border-1);
        border-radius: var(--radius-1);
        background: var(--surface-0);
        color: var(--text-1);
        font: inherit;
      }
      button {
        padding: 0 var(--space-3);
      }
      button:hover {
        background: var(--surface-hover);
      }
      input[type='url'] {
        width: 100%;
        box-sizing: border-box;
      }
      .stack {
        flex-direction: column;
        align-items: stretch;
      }
      .sites {
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .sites li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        padding: var(--space-1) 0;
      }
      .permissions li {
        flex-direction: column;
        align-items: stretch;
      }
      .permissions .site {
        font-weight: 600;
        overflow-wrap: anywhere;
      }
      .permission {
        display: flex;
        align-items: center;
        gap: var(--space-2);
      }
      .permission > span {
        flex: 1;
      }
      .add-site {
        display: flex;
        gap: var(--space-2);
      }
      .add-site input {
        flex: 1;
      }
      :focus-visible {
        outline: 2px solid var(--focus-ring);
        outline-offset: 1px;
      }
    `,
  ];

  declare revision: number;
  declare searchError: boolean;
  /** Whether the last font name was not one. */
  declare fontError: boolean;
  /** Whether the last page to add at start was not a web address. */
  declare pageError: boolean;
  /** Whether the last search engine to add was not valid. */
  declare engineError: boolean;
  /** Whether the last tile to add had no web address. */
  declare tileError: boolean;
  /** Whether the chosen image could not be the background of the new tab page. */
  declare imageError: boolean;
  /** What the last import or export of a theme did. */
  declare themeMessage: { readonly alert: boolean; readonly text: string } | undefined;
  /** The shortcuts of every command, as the window uses them, once loaded. */
  declare shortcuts: ShortcutList | undefined;
  /** The command whose new shortcut the page waits for. */
  declare recording: WindowCommand | undefined;
  /** Why the last shortcut was not taken, or which command it would take it from. */
  declare shortcutNote: ShortcutNote | undefined;
  /** Whether the address of a DNS over HTTPS service was not valid. */
  declare dnsError: boolean;
  /** Whether the field for the address of another DNS over HTTPS service shows. */
  declare customDns: boolean;
  /** Whether the browsing data was just cleared. */
  declare dataCleared: boolean;
  /** Whether the last home page was not a web address. */
  declare homeError: boolean;
  /** Whether the last name of a font for web pages was not one. */
  declare webFontError: boolean;
  declare customSearch: boolean;
  /** Whether the content blocker has no usable filter data. */
  declare blockerFailed: boolean;
  /** Whether the last site to add was not a site name. */
  declare siteError: boolean;
  /** What the search field holds. */
  declare query: string;
  /** The section in view, which the navigation marks. */
  declare current: string;
  /** Whether the page shows only the settings that differ from their defaults. */
  declare changedOnly: boolean;
  /** The outcome of the last import, if it needs telling. */
  declare message: { readonly alert: boolean; readonly text: string } | undefined;
  bridge: PageBridge | undefined;
  i18n: Translator | undefined;
  private client: SettingsClient | undefined;
  /** Stops listening for recorded shortcuts. */
  private unsubscribeShortcuts: (() => void) | undefined;
  /** Stops listening for shortcuts that changed without a change of a setting. */
  private unsubscribeShortcutChanges: (() => void) | undefined;
  /** Stops listening for the browser's requests to show a row again. */
  private unsubscribeReveal: (() => void) | undefined;
  /** The value of the shortcut setting, as JSON, that the shortcuts were loaded for. */
  private shortcutsLoaded: string | undefined;
  /** The toolbar button that moved, to focus again once the list shows its new place. */
  private toolbarFocus:
    { readonly item: ToolbarItem; readonly index: number; readonly step: -1 | 1 } | undefined;

  constructor() {
    super();
    this.revision = 0;
    this.searchError = false;
    this.fontError = false;
    this.pageError = false;
    this.engineError = false;
    this.tileError = false;
    this.imageError = false;
    this.themeMessage = undefined;
    this.shortcuts = undefined;
    this.recording = undefined;
    this.shortcutNote = undefined;
    this.dnsError = false;
    this.customDns = false;
    this.dataCleared = false;
    this.homeError = false;
    this.webFontError = false;
    this.customSearch = false;
    this.blockerFailed = false;
    this.siteError = false;
    this.query = '';
    this.current = 'appearance';
    this.changedOnly = false;
    this.message = undefined;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.bridge === undefined) {
      return;
    }
    this.unsubscribeShortcuts = this.bridge.on(
      'settings.shortcutRecorded',
      (payload) => void this.takeShortcut(payload),
    );
    // A policy can turn commands off, and with them their shortcuts, without a change of a
    // setting.
    this.unsubscribeShortcutChanges = this.bridge.on('settings.shortcutsChanged', () => {
      this.shortcutsLoaded = undefined;
      this.loadShortcuts();
    });
    // The browser opens the address that the page shows already, such as from a link to a
    // row: no change of the address tells the page, so the browser does.
    this.unsubscribeReveal = this.bridge.on('settings.reveal', (payload) => {
      const id: unknown =
        typeof payload === 'object' && payload !== null ? Reflect.get(payload, 'id') : undefined;
      if (typeof id === 'string') this.reveal(`#${encodeURIComponent(id)}`);
    });
    this.client = new SettingsClient(this.bridge, () => {
      this.revision += 1;
      // The shortcuts depend on the setting and on the defaults of the system.
      this.loadShortcuts();
    });
    void this.client.load().then(() => {
      this.customSearch = this.engineId() === 'custom';
      this.reveal(location.hash);
      document.documentElement.dataset['ready'] = 'true';
    });
    addEventListener('hashchange', this.onHashChange);
    addEventListener('scroll', this.onScroll, { passive: true });
    addEventListener('resize', this.onScroll, { passive: true });
    void this.bridge
      .invoke('settings.getBlockerStatus', {})
      .then((result) => {
        this.blockerFailed =
          typeof result === 'object' &&
          result !== null &&
          Reflect.get(result, 'status') === 'failed';
      })
      .catch(() => undefined);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribeShortcuts?.();
    this.unsubscribeShortcutChanges?.();
    this.unsubscribeReveal?.();
    removeEventListener('hashchange', this.onHashChange);
    removeEventListener('scroll', this.onScroll);
    removeEventListener('resize', this.onScroll);
    cancelAnimationFrame(this.scrollFrame);
    this.client?.dispose();
  }

  protected override updated(): void {
    this.focusMovedToolbarItem();
    paintSwatches(this.renderRoot, this.client?.accents ?? []);
    this.paintThemes();
    this.markSection();
  }

  /** The frame that marks the section after a scroll, or 0 when none is waiting. */
  private scrollFrame = 0;
  /** Where the page stood when the navigation showed a section, until it scrolls. */
  private chosenTop: number | undefined;

  private readonly onScroll = (): void => {
    if (this.scrollFrame !== 0) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0;
      this.markSection();
    });
  };

  /**
   * Marks the section in view in the navigation: the last one whose heading is at the top of
   * the window or above it, and the last section at the end of the page, which may be too
   * short to reach the top. A section that the navigation showed stays marked until the page
   * scrolls, because a short one may stop below the top as well.
   */
  private markSection(): void {
    const page = document.scrollingElement ?? document.documentElement;
    if (this.chosenTop !== undefined) {
      if (Math.abs(page.scrollTop - this.chosenTop) < 1) return;
      this.chosenTop = undefined;
    }
    const headings = [...this.renderRoot.querySelectorAll<HTMLElement>('h2[id]')];
    let marked = headings[0]?.id;
    if (page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 1) {
      marked = headings.at(-1)?.id;
    } else {
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top > sectionLine) break;
        marked = heading.id;
      }
    }
    if (marked !== undefined && marked !== this.current) this.current = marked;
  }

  /** The settings of a row that differ from their defaults. */
  private changedOf(row: PageRow): string[] {
    return (row.settings ?? [row.id]).filter((key) => this.client?.get(key)?.changed === true);
  }

  /** Whether a row differs from its defaults. */
  private rowChanged(row: PageRow): boolean {
    return row.changed?.() ?? this.changedOf(row).length > 0;
  }

  /**
   * The button that sets the changed settings of a row back to their defaults, or that resets
   * a row in its own way while it differs from its defaults.
   */
  private renderReset(row: PageRow): TemplateResult | typeof nothing {
    const title = row.keys[0];
    const keys = row.changed === undefined ? this.changedOf(row) : [];
    const own = row.reset !== undefined && row.changed?.() === true;
    if ((keys.length === 0 && !own) || title === undefined) return nothing;
    return html`<button
      type="button"
      class="reset"
      aria-label=${this.t('settings.resetOne', { setting: this.t(title) })}
      @click=${() => {
        if (own) row.reset?.();
        else void this.bridge?.invoke('settings.reset', { keys });
      }}
    >
      ${this.t('settings.resetShort')}
    </button>`;
  }

  /**
   * Sets every setting that differs from its default back, after the question, also those
   * that no row shows at the moment.
   */
  private async resetAll(): Promise<void> {
    this.renderRoot.querySelector('dialog')?.close();
    await this.bridge?.invoke('settings.reset', { keys: this.client?.changedKeys() ?? [] });
  }

  private async exportFile(): Promise<void> {
    this.message = undefined;
    await this.bridge?.invoke('settings.export', {});
  }

  private async importFile(): Promise<void> {
    this.message = undefined;
    const result: unknown = await this.bridge?.invoke('settings.import', {});
    if (typeof result !== 'object' || result === null) return;
    if (Reflect.get(result, 'ok') === true) {
      const count = String(Reflect.get(result, 'applied'));
      const skipped = Number(Reflect.get(result, 'skipped'));
      this.message = {
        alert: false,
        text:
          skipped > 0
            ? this.t('settings.importSkipped', { count, skipped: String(skipped) })
            : this.t('settings.importDone', { count }),
      };
    } else if (Reflect.get(result, 'error') === 'invalid') {
      this.message = { alert: true, text: this.t('settings.importInvalid') };
    }
  }

  /**
   * Whether the organization sets or suggests the value of one of the settings of a row, or
   * set it wrongly.
   */
  private isManaged(...settings: readonly (SettingView | undefined)[]): boolean {
    return settings.some(
      (setting) =>
        setting?.locked === true ||
        setting?.recommended === true ||
        setting?.policyIgnored !== undefined,
    );
  }

  /**
   * The notes of a row whose values the organization sets or suggests, and one note for each
   * of its settings whose value of the organization does not apply, or else nothing.
   * @param settings - The settings of the row; a row such as secure DNS shows two.
   */
  private managedNote(
    ...settings: readonly (SettingView | undefined)[]
  ): TemplateResult | typeof nothing {
    if (!this.isManaged(...settings)) return nothing;
    const managed = settings.some((setting) => setting?.locked === true)
      ? html`<span class="note">${lockIcon}${this.t('settings.managed')}</span>`
      : settings.some((setting) => setting?.recommended === true)
        ? html`<span class="note">${this.t('settings.recommended')}</span>`
        : nothing;
    const ignored = settings.flatMap((setting) =>
      setting?.policyIgnored === undefined
        ? []
        : [
            html`<span class="note"
              >${this.t(policyIgnoredNotes[setting.policyIgnored.state], {
                policy: setting.policyIgnored.policy,
              })}</span
            >`,
          ],
    );
    return html`${managed}${ignored}`;
  }

  private readonly onHashChange = (): void => this.reveal(location.hash);

  /**
   * Shows a section or a setting that a link names, such as `#tabs.position`, and gives the
   * focus to its first control. The name is only looked up, never put into the page.
   * @param hash - The fragment of the page's address.
   */
  private reveal(hash: string): void {
    let id = '';
    try {
      id = decodeURIComponent(hash.replace(/^#/, ''));
    } catch {
      return;
    }
    if (id === '') return;
    // A search, or the list of changed settings only, could hide what the link names.
    this.query = '';
    this.changedOnly = false;
    void this.updateComplete.then(() => {
      const root = this.renderRoot;
      const row = root.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
      const heading = root.querySelector<HTMLElement>(`h2[id="${CSS.escape(id)}"]`);
      const target = row ?? heading;
      if (target === null) return;
      target.scrollIntoView({ block: 'start' });
      const control = row?.querySelector<HTMLElement>('input, select, button') ?? target;
      control.focus({ preventScroll: true });
      if (heading !== null) {
        this.current = id;
        this.chosenTop = (document.scrollingElement ?? document.documentElement).scrollTop;
      } else {
        this.chosenTop = undefined;
        this.markSection();
      }
    });
  }

  /**
   * How the page draws each row of the settings index, by the row's id, and how it tells
   * whether a row differs from its defaults when the row resets in its own way. Every row of
   * the index has a view here, and every view a row.
   */
  static readonly rowViews: Readonly<Record<string, (page: SettingsPage) => RowView>> = {
    'appearance.colorMode': (page) => ({
      render: () => page.renderChoice('appearance.colorMode', 'settings.colorMode'),
    }),
    'appearance.theme': (page) => ({ render: () => page.renderTheme() }),
    'appearance.accent': (page) => ({ render: () => page.renderAccent() }),
    layout: (page) => ({ render: () => page.renderLayout() }),
    'appearance.density': (page) => ({
      render: () => page.renderChoice('appearance.density', 'settings.density'),
    }),
    'appearance.textSize': (page) => ({
      render: () => page.renderChoice('appearance.textSize', 'settings.textSize'),
    }),
    'appearance.font': (page) => ({ render: () => page.renderFont() }),
    'fonts.size': (page) => ({ render: () => page.renderWebTextSize() }),
    'fonts.web': (page) => ({ render: () => page.renderWebFonts() }),
    'zoom.default': (page) => ({ render: () => page.renderPageZoom() }),
    'toolbar.items': (page) => ({ render: () => page.renderToolbar() }),
    'tabs.position': (page) => ({
      render: () => page.renderChoice('tabs.position', 'settings.tabPosition'),
    }),
    // The toolbar joins the row of the tabs, and the rows hide, only with the tabs at the top.
    'toolbar.placement': (page) => ({
      render: () =>
        page.renderChoice('toolbar.placement', 'settings.toolbarPlacement', page.tabsAtTop()),
    }),
    'toolbar.autoHide': (page) => ({
      render: () =>
        page.renderToggle(
          'toolbar.autoHide',
          'settings.autoHide',
          'settings.autoHideNote',
          page.tabsAtTop(),
        ),
    }),
    'appearance.titleBar': (page) => ({
      render: () => page.renderChoice('appearance.titleBar', 'settings.titleBar'),
    }),
    'bookmarks.bar': (page) => ({
      render: () =>
        page.renderToggle('bookmarks.bar', 'settings.bookmarksBar', 'settings.bookmarksBarNote'),
    }),
    'splitView.enabled': (page) => ({
      render: () =>
        page.renderToggle('splitView.enabled', 'settings.splitView', 'settings.splitViewNote'),
    }),
    'workspaces.enabled': (page) => ({
      render: () =>
        page.renderToggle('workspaces.enabled', 'settings.workspaces', 'settings.workspacesNote'),
    }),
    'startup.page': (page) => ({
      render: () => page.renderChoice('startup.page', 'settings.startupPage'),
    }),
    'startup.urls': (page) => ({ render: () => page.renderStartupPages() }),
    'home.button': (page) => ({
      render: () =>
        page.renderToggle('home.button', 'settings.homeButton', 'settings.homeButtonNote'),
    }),
    'home.page': (page) => ({ render: () => page.renderHomePage() }),
    'newtab.search': (page) => ({
      render: () =>
        page.renderToggle('newtab.search', 'settings.newTabSearch', 'settings.newTabSearchNote'),
    }),
    'newtab.clock': (page) => ({
      render: () =>
        page.renderToggle('newtab.clock', 'settings.newTabClock', 'settings.newTabClockNote'),
    }),
    'newtab.mostVisited': (page) => ({
      render: () =>
        page.renderToggle(
          'newtab.mostVisited',
          'settings.newTabMostVisited',
          'settings.newTabMostVisitedNote',
        ),
    }),
    'newtab.background': (page) => ({ render: () => page.renderNewTabBackground() }),
    'newtab.tiles': (page) => ({ render: () => page.renderTiles() }),
    'downloads.folder': (page) => ({ render: () => page.renderDownloadFolder() }),
    'downloads.ask': (page) => ({
      render: () =>
        page.renderToggle('downloads.ask', 'settings.downloadAsk', 'settings.downloadAskNote'),
    }),
    'reader.enabled': (page) => ({
      render: () => page.renderToggle('reader.enabled', 'settings.reader', 'settings.readerNote'),
    }),
    'reader.font': (page) => ({
      render: () => page.renderChoice('reader.font', 'settings.readerFont'),
    }),
    'pictureInPicture.enabled': (page) => ({
      render: () =>
        page.renderToggle(
          'pictureInPicture.enabled',
          'settings.pictureInPicture',
          'settings.pictureInPictureNote',
        ),
    }),
    'tabs.sleep': (page) => ({
      render: () => page.renderToggle('tabs.sleep', 'settings.tabSleep', 'settings.tabSleepNote'),
    }),
    'tabs.sleepAfter': (page) => ({ render: () => page.renderTabSleepAfter() }),
    'i18n.language': (page) => ({ render: () => page.renderLanguage() }),
    'search.urlTemplate': (page) => ({ render: () => page.renderSearch() }),
    'search.engines': (page) => ({ render: () => page.renderSearchEngines() }),
    'search.bangs': (page) => ({ render: () => page.renderBangs() }),
    'contentBlocker.enabled': (page) => ({
      render: () =>
        html`${page.renderToggle(
          'contentBlocker.enabled',
          'settings.contentBlocker',
          'settings.contentBlockerNote',
        )}${
          page.blockerFailed
            ? html`<p class="row note problem" role="alert">
                ${page.t('settings.contentBlockerFailed')}
              </p>`
            : nothing
        }`,
    }),
    'contentBlocker.cookieNotices': (page) => ({
      render: () =>
        page.renderToggle(
          'contentBlocker.cookieNotices',
          'settings.cookieNotices',
          'settings.cookieNoticesNote',
        ),
    }),
    'contentBlocker.annoyances': (page) => ({
      render: () =>
        page.renderToggle(
          'contentBlocker.annoyances',
          'settings.annoyances',
          'settings.annoyancesNote',
        ),
    }),
    'contentBlocker.allowedSites': (page) => ({ render: () => page.renderAllowedSites() }),
    'privacy.blockThirdPartyCookies': (page) => ({
      render: () =>
        page.renderToggle(
          'privacy.blockThirdPartyCookies',
          'settings.thirdPartyCookies',
          'settings.thirdPartyCookiesNote',
        ),
    }),
    'privacy.httpsFirst': (page) => ({
      render: () =>
        page.renderToggle('privacy.httpsFirst', 'settings.httpsFirst', 'settings.httpsFirstNote'),
    }),
    'network.secureDns': (page) => ({ render: () => page.renderSecureDns() }),
    'clear-data': (page) => ({ render: () => page.renderClearData() }),
    // Both rows show decisions of sites from one setting, so each resets only its own part.
    'permissions.popups': (page) => ({
      render: () => page.renderPopups(),
      changed: () => page.popupsChanged(),
      reset: () => page.resetPopups(),
    }),
    'permissions.sites': (page) => ({
      render: () => page.renderSitePermissions(),
      changed: () =>
        page.client?.get('permissions.sites')?.locked === false &&
        page.hasDecisions(shownPermissions),
      reset: () => page.forgetDecisions(shownPermissions),
    }),
    'commandPalette.enabled': (page) => ({
      render: () =>
        page.renderToggle(
          'commandPalette.enabled',
          'settings.commandPalette',
          'settings.commandPaletteNote',
        ),
    }),
    ...Object.fromEntries(
      windowCommands.map((command) => [
        shortcutRowId(command),
        (page: SettingsPage): RowView => ({
          render: () => page.renderShortcut(command),
          changed: () => page.hasOwnShortcut(command),
        }),
      ]),
    ),
    'shortcuts-reset': (page) => ({
      render: () => page.renderShortcutsReset(),
      changed: () => page.client?.get('keys.shortcuts')?.changed === true,
    }),
    'keys.altOpensMenu': (page) => ({
      render: () =>
        page.renderToggle(
          'keys.altOpensMenu',
          'settings.altOpensMenu',
          'settings.altOpensMenuNote',
        ),
    }),
    'default-browser': (page) => ({
      render: () =>
        html`<default-browser .bridge=${page.bridge} .i18n=${page.i18n}></default-browser>`,
    }),
    import: (page) => ({
      render: () =>
        html`<p class="intro">${page.t('import.note')}</p>
          <browser-import .bridge=${page.bridge} .i18n=${page.i18n}></browser-import>`,
    }),
    setup: (page) => ({
      render: () =>
        html`<div class="row">
          <span class="label">
            <span>${page.t('settings.setupGuide')}</span>
            <span class="note">${page.t('settings.setupGuideNote')}</span>
          </span>
          <button @click=${() => void page.bridge?.invoke('settings.openSetup', {})}>
            ${page.t('settings.setupGuideOpen')}
          </button>
        </div>`,
    }),
  };

  /**
   * The sections of the settings index with the views of their rows, without the rows that
   * the value of another setting leaves out.
   */
  private sections(): readonly PageSection[] {
    const sections: PageSection[] = [];
    for (const section of settingsIndex) {
      const rows = section.rows.flatMap((row): PageRow[] => {
        const view = SettingsPage.rowViews[row.id];
        if (view === undefined) return [];
        if (row.when !== undefined && this.client?.get(row.when.key)?.value !== row.when.value) {
          return [];
        }
        // A setting that the browser does not offer on this system has no row.
        if (row.onlyWhereOffered === true && this.client?.get(row.id) === undefined) return [];
        return [{ ...row, ...view(this) }];
      });
      sections.push({ ...section, rows });
    }
    return sections;
  }

  protected override render(): TemplateResult {
    const t = this.t;
    const sections = this.sections();
    const restart = sections
      .flatMap((section) => section.rows)
      .some((row) => this.client?.get(row.id)?.restart === true);
    const words = searchWords(this.query);
    const shown = sections
      .map((section) => {
        const all = matchesAll(textOf([section.title]), words);
        return {
          ...section,
          rows: section.rows.filter(
            (row) =>
              (all || matchesAll(textOf(row.keys, row.words), words)) &&
              (!this.changedOnly || this.rowChanged(row)),
          ),
        };
      })
      .filter((section) => section.rows.length > 0);
    return html`
      <nav aria-label=${t('settings.sections')}>
        ${sections.map(
          (section) =>
            html`<button
              type="button"
              aria-current=${this.current === section.id ? 'true' : nothing}
              @click=${() => this.reveal(section.id)}
            >
              ${t(section.title)}
            </button>`,
        )}
      </nav>
      <div>
        <h1>${t('settings.title')}</h1>
        <input
          type="search"
          aria-label=${t('settings.searchLabel')}
          placeholder=${t('settings.searchLabel')}
          .value=${this.query}
          @input=${(event: Event) => {
            const input = event.target;
            if (input instanceof HTMLInputElement) this.query = input.value;
          }}
        />
        <div class="actions">
          <button
            type="button"
            aria-pressed=${this.changedOnly ? 'true' : 'false'}
            @click=${() => (this.changedOnly = !this.changedOnly)}
          >
            ${t('settings.changedOnly')}
          </button>
          <button type="button" @click=${() => void this.exportFile()}>
            ${t('settings.export')}
          </button>
          <button type="button" @click=${() => void this.importFile()}>
            ${t('settings.import')}
          </button>
          <button
            type="button"
            @click=${() => this.renderRoot.querySelector('dialog')?.showModal()}
          >
            ${t('settings.resetAll')}
          </button>
        </div>
        ${
          this.message === undefined
            ? nothing
            : html`<p class="message" role=${this.message.alert ? 'alert' : 'status'}>
                ${this.message.text}
              </p>`
        }
        <dialog aria-labelledby="reset-question">
          <p id="reset-question">${t('settings.resetAllQuestion')}</p>
          <div class="buttons">
            <button type="button" @click=${() => this.renderRoot.querySelector('dialog')?.close()}>
              ${t('settings.cancel')}
            </button>
            <button type="button" class="primary" @click=${() => void this.resetAll()}>
              ${t('settings.resetAllConfirm')}
            </button>
          </div>
        </dialog>
        ${
          shown.length === 0
            ? html`<p class="empty" role="status">
                ${
                  this.changedOnly && this.query.trim() === ''
                    ? t('settings.changedNone')
                    : t('settings.searchEmpty', { query: this.query.trim() })
                }
              </p>`
            : nothing
        }
        ${shown.map(
          (section) =>
            html`<h2 id=${section.id} tabindex="-1">${t(section.title)}</h2>
              ${
                section.plain === true
                  ? html`<div class="plain" role="group" aria-labelledby=${section.id}>
                      ${section.rows.map((row) => html`<div data-row=${row.id}>${row.render()}</div>`)}
                    </div>`
                  : html`<section aria-labelledby=${section.id}>
                      ${section.rows.map(
                        (row) =>
                          html`<div class="slot" data-row=${row.id}>
                            ${row.render()}${this.renderReset(row)}
                          </div>`,
                      )}
                    </section>`
              }`,
        )}
        ${
          restart
            ? html`<div class="restart" role="status">
                <span>${t('settings.restartNeeded')}</span>
                <button
                  type="button"
                  class="primary"
                  @click=${() => void this.bridge?.invoke('settings.restart', {})}
                >
                  ${t('settings.restartNow')}
                </button>
              </div>`
            : nothing
        }
      </div>
    `;
  }

  private readonly t = (key: MessageKey, params?: Readonly<Record<string, string>>): string =>
    this.i18n?.t(key, params) ?? key;

  /** Translates a key that is put together from parts, such as an option of a setting. */
  private readonly tk = (key: string): string => (isMessageKey(key) ? this.t(key) : key);

  private renderLabel(
    key: MessageKey,
    setting: SettingView | undefined,
    note?: MessageKey,
  ): TemplateResult {
    return html`<span class="label">
      <span>${this.t(key)}</span>
      ${note === undefined ? nothing : html`<span class="note">${this.t(note)}</span>`}
      ${
        setting?.restart === true && !setting.locked
          ? html`<span class="note">${this.t('settings.restartNote')}</span>`
          : this.managedNote(setting)
      }
    </span>`;
  }

  /**
   * A choice between a few values, as segments.
   * @param key - The setting.
   * @param label - The name of the setting, and the start of the names of its options.
   * @param available - Whether the setting works with the other settings of now; otherwise
   *   the row says why not, and its options are disabled.
   */
  private renderChoice(
    key: ChoiceKey,
    label: MessageKey,
    available = true,
    note?: MessageKey,
  ): TemplateResult {
    const setting = this.client?.get(key);
    return html`<div class="row">
      ${
        available
          ? this.renderLabel(label, setting, note)
          : html`<span class="label">
              <span>${this.t(label)}</span>
              <span class="note">${this.t('settings.needsTopTabs')}</span>
            </span>`
      }
      <div class="segments" role="radiogroup" aria-label=${this.t(label)}>
        ${choices[key].map(
          (option) =>
            html`<label>
              <input
                type="radio"
                name=${key}
                .checked=${setting?.value === option}
                ?disabled=${setting?.locked !== false || !available}
                @change=${() => void this.client?.set(key, option)}
              />${this.tk(`${label}.${option}`)}
            </label>`,
        )}
      </div>
    </div>`;
  }

  /** Whether the tab strip is at the top, where the toolbar can join its row and rows hide. */
  private tabsAtTop(): boolean {
    return this.client?.get('tabs.position')?.value === 'top';
  }

  /**
   * The layout presets, as cards with a small window each: the one whose values the settings
   * have is checked, and none with an arrangement of one's own. A card that would change a
   * setting that the organization sets is disabled.
   */
  private renderLayout(): TemplateResult {
    const t = this.t;
    const values = Object.fromEntries(layoutKeys.map((key) => [key, this.client?.get(key)?.value]));
    const loaded = layoutKeys.every((key) => this.client?.get(key) !== undefined);
    const current = presetOf(values);
    const locked = lockedPresets(values, (key) => this.client?.get(key)?.locked === true);
    return html`<div class="row stack">
      <span class="label">
        <span id="layout-label">${t('settings.layout')}</span>
        <span class="note">${t('settings.layoutNote')}</span>
        ${
          loaded && current === undefined
            ? html`<span class="note" role="status">${t('settings.layout.custom')}</span>`
            : nothing
        }
      </span>
      <div class="layout-cards" role="radiogroup" aria-labelledby="layout-label">
        ${layoutPresetIds.map(
          (id) =>
            html`<label class="layout-card">
              <input
                type="radio"
                name="layout"
                aria-labelledby=${`layout-${id}`}
                aria-describedby=${`layout-${id}-note`}
                .checked=${live(current === id)}
                ?disabled=${!loaded || locked.includes(id)}
                @change=${() => void this.applyPreset(id)}
              />
              ${layoutPreview(id)}
              <span id=${`layout-${id}`}>${t(`settings.layout.${id}`)}</span>
              <span class="note" id=${`layout-${id}-note`}>
                ${locked.includes(id) ? t('settings.managed') : t(`settings.layout.${id}.note`)}
              </span>
            </label>`,
        )}
      </div>
    </div>`;
  }

  /**
   * Applies a layout preset. A click checks its card at once, and the change of the settings
   * shows the preset; when the browser refused it, the cards show the settings as they are.
   */
  private async applyPreset(id: LayoutPresetId): Promise<void> {
    if ((await this.client?.applyPreset(id)) !== true) this.requestUpdate();
  }

  /** The sites on which the content blocker is off, with a way to remove and to add them. */
  private renderAllowedSites(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('contentBlocker.allowedSites');
    const sites = Array.isArray(setting?.value)
      ? setting.value.filter((site): site is string => typeof site === 'string')
      : [];
    const disabled = setting?.locked !== false;
    return html`<div class="row stack">
      <span class="label">
        <span id="allowed-sites">${t('settings.allowedSites')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${t('settings.allowedSitesNote')}</span>`
        }
      </span>
      ${
        sites.length === 0
          ? html`<span class="note">${t('settings.allowedSitesNone')}</span>`
          : html`<ul class="sites" aria-labelledby="allowed-sites">
              ${sites.map(
                (site) =>
                  html`<li>
                    <span>${site}</span>
                    <button
                      ?disabled=${disabled}
                      aria-label=${t('settings.allowedSitesRemove', { site })}
                      @click=${() =>
                        void this.client?.set(
                          'contentBlocker.allowedSites',
                          sites.filter((other) => other !== site),
                        )}
                    >
                      ${t('settings.remove')}
                    </button>
                  </li>`,
              )}
            </ul>`
      }
      <form class="add-site" @submit=${(event: SubmitEvent) => this.addSite(event, sites)}>
        <input
          type="text"
          name="site"
          autocomplete="off"
          spellcheck="false"
          placeholder="example.com"
          aria-label=${t('settings.allowedSitesAdd')}
          ?disabled=${disabled}
        />
        <button type="submit" ?disabled=${disabled}>${t('settings.add')}</button>
      </form>
      ${this.siteError ? html`<span class="error" role="alert">${t('settings.allowedSitesInvalid')}</span>` : nothing}
    </div>`;
  }

  /**
   * Whether pages may open pop-ups without a click, and the sites that people allowed or
   * blocked in the address bar or in site information, each with a way to change and to remove
   * its decision. These are the choices of people: for a site that a list of the organization
   * names, the list decides, which the popover of the pop-up blocker and site information show.
   */
  private renderPopups(): TemplateResult {
    const t = this.t;
    const stored = this.client?.get('permissions.sites');
    const choice = this.client?.get('permissions.popups');
    const sites = decisionsOf(stored?.value);
    const disabled = this.popupSitesFixed();
    const origins = Object.keys(sites)
      .filter((origin) => sites[origin]?.popups !== undefined)
      .toSorted();
    const save = (next: Decisions): void => void this.client?.set('permissions.sites', next);
    return html`${this.renderChoice('permissions.popups', 'settings.popups', true, 'settings.popupsNote')}
      <div class="row stack">
        <span class="label">
          <span id="popup-sites">${t('settings.popupsSites')}</span>
          ${this.managedNote(stored, choice?.locked === true ? choice : undefined)}
        </span>
        ${
          origins.length === 0
            ? html`<span class="note">${t('settings.popupsNone')}</span>`
            : html`<ul class="sites permissions" aria-labelledby="popup-sites">
                ${origins.map((origin) => {
                  const decision = sites[origin]?.popups;
                  const label = t('settings.permission.popups');
                  const params = { permission: label, site: origin };
                  return html`<li>
                    <span class="site">${origin}</span>
                    <span class="permission">
                      <select
                        aria-label=${t('settings.permissionFor', params)}
                        ?disabled=${disabled}
                        @change=${(event: Event) => {
                          const value =
                            event.target instanceof HTMLSelectElement ? event.target.value : '';
                          if (value === 'allow' || value === 'block') {
                            save({ ...sites, [origin]: { ...sites[origin], popups: value } });
                          }
                        }}
                      >
                        <option value="allow" ?selected=${decision === 'allow'}>
                          ${t('settings.permissionAllow')}
                        </option>
                        <option value="block" ?selected=${decision === 'block'}>
                          ${t('settings.permissionBlock')}
                        </option>
                      </select>
                      <button
                        ?disabled=${disabled}
                        aria-label=${t('settings.permissionRemove', params)}
                        @click=${() => save(withoutDecision(sites, origin, 'popups'))}
                      >
                        ${t('settings.remove')}
                      </button>
                    </span>
                  </li>`;
                })}
              </ul>`
        }
      </div>`;
  }

  /**
   * Whether the choices for single sites of the row of pop-ups are fixed: while a policy sets the
   * decisions of sites, or the default for all sites, which then beats them, as in Chrome.
   */
  private popupSitesFixed(): boolean {
    return (
      this.client?.get('permissions.sites')?.locked !== false ||
      this.client?.get('permissions.popups')?.locked !== false
    );
  }

  /** Whether the row of pop-ups differs from its defaults where people may change it. */
  private popupsChanged(): boolean {
    return (
      this.client?.get('permissions.popups')?.changed === true ||
      (!this.popupSitesFixed() && this.hasDecisions(['popups']))
    );
  }

  /** Sets the choice for all sites back, and forgets the choices for single sites. */
  private resetPopups(): void {
    if (this.client?.get('permissions.popups')?.changed === true) {
      void this.bridge?.invoke('settings.reset', { keys: ['permissions.popups'] });
    }
    if (!this.popupSitesFixed() && this.hasDecisions(['popups'])) this.forgetDecisions(['popups']);
  }

  /** Whether a site has a decision about one of some permissions. */
  private hasDecisions(names: readonly PermissionName[]): boolean {
    const sites = decisionsOf(this.client?.get('permissions.sites')?.value);
    return Object.values(sites).some((site) => names.some((name) => site[name] !== undefined));
  }

  /** Forgets the decisions of every site about some permissions, and keeps the others. */
  private forgetDecisions(names: readonly PermissionName[]): void {
    const sites = decisionsOf(this.client?.get('permissions.sites')?.value);
    void this.client?.set('permissions.sites', withoutPermissions(sites, names));
  }

  /** What sites may use, by site, with a way to change and to remove each decision. */
  private renderSitePermissions(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('permissions.sites');
    const sites = decisionsOf(setting?.value);
    const disabled = setting?.locked !== false;
    // The pop-ups of sites have their own row.
    const origins = Object.keys(sites)
      .filter((origin) => shownPermissions.some((name) => sites[origin]?.[name] !== undefined))
      .toSorted();
    const save = (next: Decisions): void => void this.client?.set('permissions.sites', next);
    return html`<div class="row stack">
      <span class="label">
        <span id="site-permissions">${t('settings.sitePermissions')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${t('settings.sitePermissionsNote')}</span>`
        }
      </span>
      ${
        origins.length === 0
          ? html`<span class="note">${t('settings.sitePermissionsNone')}</span>`
          : html`<ul class="sites permissions" aria-labelledby="site-permissions">
              ${origins.map(
                (origin) =>
                  html`<li>
                    <span class="site">${origin}</span>
                    ${shownPermissions.map((name) => {
                      const decision = sites[origin]?.[name];
                      if (decision === undefined) return nothing;
                      const label = t(permissionLabels[name]);
                      const params = { permission: label, site: origin };
                      return html`<span class="permission">
                        <span>${label}</span>
                        <select
                          aria-label=${t('settings.permissionFor', params)}
                          ?disabled=${disabled}
                          @change=${(event: Event) => {
                            const value =
                              event.target instanceof HTMLSelectElement ? event.target.value : '';
                            if (value === 'allow' || value === 'block') {
                              save({ ...sites, [origin]: { ...sites[origin], [name]: value } });
                            }
                          }}
                        >
                          <option value="allow" ?selected=${decision === 'allow'}>
                            ${t('settings.permissionAllow')}
                          </option>
                          <option value="block" ?selected=${decision === 'block'}>
                            ${t('settings.permissionBlock')}
                          </option>
                        </select>
                        <button
                          ?disabled=${disabled}
                          aria-label=${t('settings.permissionRemove', params)}
                          @click=${() => save(withoutDecision(sites, origin, name))}
                        >
                          ${t('settings.remove')}
                        </button>
                      </span>`;
                    })}
                  </li>`,
              )}
            </ul>`
      }
    </div>`;
  }

  /** Adds the site of the form's field to the sites without blocking. */
  private addSite(event: SubmitEvent, sites: readonly string[]): void {
    // The page cannot submit forms; it saves the setting instead.
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const field = form.elements.namedItem('site');
    if (!(field instanceof HTMLInputElement)) return;
    const site = hostOf(field.value);
    this.siteError = site === undefined;
    if (site === undefined) return;
    field.value = '';
    if (!sites.includes(site)) {
      void this.client?.set('contentBlocker.allowedSites', [...sites, site].toSorted());
    }
  }

  /**
   * A switch for a setting.
   * @param key - The setting.
   * @param label - Its name.
   * @param note - What it does.
   * @param available - Whether the setting works with the other settings of now; otherwise
   *   the row says why not, and the switch is disabled.
   */
  private renderToggle(
    key: string,
    label: MessageKey,
    note: MessageKey,
    available = true,
  ): TemplateResult {
    const setting = this.client?.get(key);
    // A change that waits for a restart says so in place of the description.
    const shown: MessageKey = !available
      ? 'settings.needsTopTabs'
      : setting?.restart === true
        ? 'settings.restartNote'
        : note;
    return html`<div class="row">
      <label class="label" for=${key}>
        <span>${this.t(label)}</span>
        ${
          available && this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${this.t(shown)}</span>`
        }
      </label>
      <input
        id=${key}
        type="checkbox"
        role="switch"
        .checked=${setting?.value === true}
        ?disabled=${setting?.locked !== false || !available}
        @change=${(event: Event) => {
          const input = event.target;
          if (input instanceof HTMLInputElement) void this.client?.set(key, input.checked);
        }}
      />
    </div>`;
  }

  /** The colors of the custom theme, as the setting has them. */
  private customTheme(): CustomTheme {
    const value = this.client?.get('appearance.customTheme')?.value;
    const palette = (mode: 'light' | 'dark'): CustomTheme['light'] => {
      const colors: unknown =
        typeof value === 'object' && value !== null ? Reflect.get(value, mode) : undefined;
      return Object.fromEntries(
        paletteTokens.flatMap((token) => {
          const color: unknown =
            typeof colors === 'object' && colors !== null ? Reflect.get(colors, token) : undefined;
          return typeof color === 'string' ? [[token, color]] : [];
        }),
      );
    };
    return { light: palette('light'), dark: palette('dark') };
  }

  /** A color of the custom theme, or Astela's where none was chosen, as `#rrggbb`. */
  private customColor(theme: CustomTheme, mode: 'light' | 'dark', token: PaletteToken): string {
    return theme[mode][token] ?? hexOf(builtInThemes.astela[mode][token]);
  }

  /** Gives each theme card the colors of its theme, for both modes. */
  private paintThemes(): void {
    const custom = this.customTheme();
    for (const card of this.renderRoot.querySelectorAll<HTMLElement>('[data-theme]')) {
      const id = card.dataset['theme'];
      for (const mode of ['light', 'dark'] as const) {
        for (const token of ['surface-0', 'surface-2', 'text-1', 'text-2'] as const) {
          const color = isThemeId(id)
            ? builtInThemes[id][mode][token]
            : this.customColor(custom, mode, token);
          card.style.setProperty(`--${mode}-${token}`, color);
        }
      }
    }
  }

  /** The theme: a card for each built-in theme and for the custom one, with its colors. */
  private renderTheme(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('appearance.theme');
    const value = typeof setting?.value === 'string' ? setting.value : 'astela';
    return html`<div class="row stack">
        <span class="label">
          <span id="theme-label">${t('settings.theme')}</span>
          ${
            this.isManaged(setting)
              ? this.managedNote(setting)
              : html`<span class="note">${t('settings.themeNote')}</span>`
          }
        </span>
        <div class="theme-cards" role="radiogroup" aria-labelledby="theme-label">
          ${[...themeIds, 'custom' as const].map(
            (id) =>
              html`<label class="theme-card" data-theme=${id}>
                <input
                  type="radio"
                  name="theme"
                  .checked=${value === id}
                  ?disabled=${setting?.locked !== false}
                  @change=${() => void this.client?.set('appearance.theme', id)}
                />
                <svg viewBox="0 0 96 48" aria-hidden="true">
                  <rect class="page" width="96" height="48" rx="4" />
                  <rect class="bar" width="96" height="12" />
                  <rect class="line" x="8" y="20" width="52" height="5" rx="2.5" />
                  <rect class="line second" x="8" y="31" width="36" height="5" rx="2.5" />
                  <circle class="accent" cx="82" cy="36" r="6" />
                </svg>
                <span>${t(`settings.theme.${id}`)}</span>
              </label>`,
          )}
        </div>
      </div>
      ${value === 'custom' ? this.renderCustomTheme() : nothing}`;
  }

  /** The colors of the custom theme, with their contrast, and its import and export. */
  private renderCustomTheme(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('appearance.customTheme');
    const disabled = setting?.locked !== false;
    const theme = this.customTheme();
    const set = (mode: 'light' | 'dark', token: PaletteToken, color: string): void => {
      void this.client?.set('appearance.customTheme', {
        ...theme,
        [mode]: { ...theme[mode], [token]: color },
      });
    };
    // Texts need a contrast of 4.5:1 on the surfaces they appear on, as WCAG requires.
    const problems = (['light', 'dark'] as const).flatMap((mode) =>
      (['text-1', 'text-2'] as const).flatMap((text) =>
        (['surface-0', 'surface-1', 'surface-2', 'surface-hover'] as const).flatMap((surface) => {
          const ratio = contrastOf(
            this.customColor(theme, mode, text),
            this.customColor(theme, mode, surface),
          );
          return ratio < 4.5 ? [{ mode, text, surface, ratio }] : [];
        }),
      ),
    );
    return html`<div class="row stack custom-theme">
      <span class="label">
        <span>${t('settings.themeColors')}</span>
        <span class="note">${t('settings.themeColorsNote')}</span>
      </span>
      <table class="theme-colors">
        <thead>
          <tr>
            <th></th>
            <th scope="col">${t('settings.colorMode.light')}</th>
            <th scope="col">${t('settings.colorMode.dark')}</th>
          </tr>
        </thead>
        <tbody>
          ${paletteTokens.map(
            (token) =>
              html`<tr>
                <th scope="row">${t(`settings.themeColor.${token}`)}</th>
                ${(['light', 'dark'] as const).map(
                  (mode) =>
                    html`<td>
                      <input
                        type="color"
                        aria-label=${t(`settings.themeColorOf.${mode}`, {
                          part: t(`settings.themeColor.${token}`),
                        })}
                        .value=${this.customColor(theme, mode, token)}
                        ?disabled=${disabled}
                        @change=${(event: Event) => {
                          const input = event.target;
                          if (input instanceof HTMLInputElement) set(mode, token, input.value);
                        }}
                      />
                    </td>`,
                )}
              </tr>`,
          )}
        </tbody>
      </table>
      ${problems.map(
        (problem) =>
          html`<p class="note problem" role="alert">
            ${t('settings.themeContrast', {
              text: t(`settings.themeColor.${problem.text}`),
              surface: t(`settings.themeColor.${problem.surface}`),
              mode: t(`settings.themeMode.${problem.mode}`),
              ratio: formatRatio(problem.ratio, this.i18n?.language),
            })}
          </p>`,
      )}
      <div class="buttons">
        <label class="from">
          <span>${t('settings.themeStartFrom')}</span>
          <select
            ?disabled=${disabled}
            @change=${(event: Event) => {
              const select = event.target;
              if (!(select instanceof HTMLSelectElement) || !isThemeId(select.value)) return;
              void this.client?.set('appearance.customTheme', hexTheme(select.value));
              select.value = '';
            }}
          >
            <option value="">…</option>
            ${themeIds.map((id) => html`<option value=${id}>${t(`settings.theme.${id}`)}</option>`)}
          </select>
        </label>
        <button type="button" @click=${() => void this.exportTheme()}>
          ${t('settings.themeExport')}
        </button>
        <button type="button" ?disabled=${disabled} @click=${() => void this.importTheme()}>
          ${t('settings.themeImport')}
        </button>
      </div>
      ${
        this.themeMessage === undefined
          ? nothing
          : html`<p class="note" role=${this.themeMessage.alert ? 'alert' : 'status'}>
              ${this.themeMessage.text}
            </p>`
      }
    </div>`;
  }

  private async exportTheme(): Promise<void> {
    this.themeMessage = undefined;
    const result = await this.bridge?.invoke('settings.exportTheme', {});
    if (typeof result === 'object' && result !== null && Reflect.get(result, 'saved') === true) {
      this.themeMessage = { alert: false, text: this.t('settings.themeExported') };
    }
  }

  private async importTheme(): Promise<void> {
    this.themeMessage = undefined;
    const result = await this.bridge?.invoke('settings.importTheme', {});
    if (typeof result !== 'object' || result === null) return;
    if (Reflect.get(result, 'ok') === true) {
      this.themeMessage = { alert: false, text: this.t('settings.themeImported') };
    } else if (Reflect.get(result, 'error') === 'invalid') {
      this.themeMessage = { alert: true, text: this.t('settings.themeInvalid') };
    }
  }

  private renderAccent(): TemplateResult {
    const setting = this.client?.get('appearance.accent');
    const disabled = setting?.locked !== false;
    const value = typeof setting?.value === 'string' ? setting.value : '';
    return html`<div class="row">
      ${this.renderLabel('settings.accent', setting)}
      <div class="swatches" role="radiogroup" aria-label=${this.t('settings.accent')}>
        ${(this.client?.accents ?? []).map(
          (accent) =>
            html`<label title=${this.tk(`settings.accent.${accent.id}`)} data-accent=${accent.id}>
              <input
                type="radio"
                name="accent"
                aria-label=${this.tk(`settings.accent.${accent.id}`)}
                .checked=${setting?.value === accent.id}
                ?disabled=${disabled}
                @change=${() => void this.client?.set('appearance.accent', accent.id)}
              /><span class="swatch"></span>
            </label>`,
        )}
        <input
          type="color"
          aria-label=${this.t('settings.accent.custom')}
          title=${this.t('settings.accent.custom')}
          .value=${value.startsWith('#') ? value : '#3366cc'}
          ?disabled=${disabled}
          @change=${(event: Event) => {
            const input = event.target;
            if (input instanceof HTMLInputElement) {
              void this.client?.set('appearance.accent', input.value);
            }
          }}
        />
      </div>
    </div>`;
  }

  /** The font of the browser, by name; an empty field keeps the font of the system. */
  private renderFont(): TemplateResult {
    const setting = this.client?.get('appearance.font');
    return html`<div class="row stack">
      <label class="label" for="ui-font">
        <span>${this.t('settings.font')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${this.t('settings.fontNote')}</span>`
        }
      </label>
      <input
        id="ui-font"
        type="text"
        spellcheck="false"
        autocomplete="off"
        maxlength="64"
        placeholder=${this.t('settings.fontSystem')}
        .value=${typeof setting?.value === 'string' ? setting.value : ''}
        ?disabled=${setting?.locked !== false}
        aria-invalid=${this.fontError ? 'true' : 'false'}
        @change=${(event: Event) => void this.setFont(event)}
      />
      ${
        this.fontError
          ? html`<span class="error" role="alert">${this.t('settings.fontInvalid')}</span>`
          : nothing
      }
    </div>`;
  }

  private async setFont(event: Event): Promise<void> {
    const input = event.target;
    if (input instanceof HTMLInputElement && this.client !== undefined) {
      this.fontError = !(await this.client.set('appearance.font', input.value.trim()));
    }
  }

  /** The pages that open at start, in their order, with a way to remove and to add them. */
  private renderStartupPages(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('startup.urls');
    const pages = Array.isArray(setting?.value)
      ? setting.value.filter((url): url is string => typeof url === 'string')
      : [];
    const disabled = setting?.locked !== false;
    return html`<div class="row stack">
      <span class="label">
        <span id="startup-pages">${t('settings.startupPages')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${t('settings.startupPagesNote')}</span>`
        }
      </span>
      ${
        pages.length === 0
          ? html`<span class="note">${t('settings.startupPagesNone')}</span>`
          : html`<ul class="sites" aria-labelledby="startup-pages">
              ${pages.map(
                (url, index) =>
                  html`<li>
                    <span>${url}</span>
                    <button
                      ?disabled=${disabled}
                      aria-label=${t('settings.startupPagesRemove', { page: url })}
                      @click=${() =>
                        void this.client?.set(
                          'startup.urls',
                          pages.filter((_page, other) => other !== index),
                        )}
                    >
                      ${t('settings.remove')}
                    </button>
                  </li>`,
              )}
            </ul>`
      }
      <form class="add-site" @submit=${(event: SubmitEvent) => this.addStartupPage(event, pages)}>
        <input
          type="text"
          inputmode="url"
          name="page"
          autocomplete="off"
          spellcheck="false"
          placeholder="https://example.com"
          aria-label=${t('settings.startupPagesAdd')}
          ?disabled=${disabled}
        />
        <button type="submit" ?disabled=${disabled}>${t('settings.add')}</button>
      </form>
      ${
        this.pageError
          ? html`<span class="error" role="alert">${t('settings.addressInvalid')}</span>`
          : nothing
      }
    </div>`;
  }

  private addStartupPage(event: SubmitEvent, pages: readonly string[]): void {
    // The page cannot submit forms; it saves the setting instead.
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const field = form.elements.namedItem('page');
    if (!(field instanceof HTMLInputElement)) return;
    const url = webAddressOf(field.value);
    this.pageError = url === undefined;
    if (url === undefined) return;
    field.value = '';
    if (!pages.includes(url)) void this.client?.set('startup.urls', [...pages, url]);
  }

  /** The page of the home button; an empty field opens the new tab page. */
  private renderHomePage(): TemplateResult {
    const setting = this.client?.get('home.page');
    return html`<div class="row stack">
      <label class="label" for="home-page">
        <span>${this.t('settings.homePage')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${this.t('settings.homePageNote')}</span>`
        }
      </label>
      <input
        id="home-page"
        type="text"
        inputmode="url"
        spellcheck="false"
        autocomplete="off"
        placeholder=${this.t('settings.homePageNewTab')}
        .value=${typeof setting?.value === 'string' ? setting.value : ''}
        ?disabled=${setting?.locked !== false}
        aria-invalid=${this.homeError ? 'true' : 'false'}
        @change=${(event: Event) => void this.setHomePage(event)}
      />
      ${
        this.homeError
          ? html`<span class="error" role="alert">${this.t('settings.addressInvalid')}</span>`
          : nothing
      }
    </div>`;
  }

  private async setHomePage(event: Event): Promise<void> {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || this.client === undefined) return;
    const text = input.value.trim();
    const url = text === '' ? '' : webAddressOf(text);
    this.homeError = url === undefined || !(await this.client.set('home.page', url));
  }

  /** The size of the text of web pages, from a list of sizes; new tabs use it. */
  private renderWebTextSize(): TemplateResult {
    const setting = this.client?.get('fonts.size');
    const value = typeof setting?.value === 'number' ? setting.value : 16;
    // A size from a policy or an import that the list does not offer is shown as well.
    const sizes = [...new Set([...webTextSizes, value])].toSorted((a, b) => a - b);
    const label = (size: number): string => {
      const key = `settings.webTextSize.${String(size)}`;
      return isMessageKey(key) ? this.t(key) : `${String(size)} px`;
    };
    return html`<div class="row">
      <span class="label">
        <span>${this.t('settings.webTextSize')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${this.t('settings.webTextSizeNote')}</span>`
        }
      </span>
      <select
        aria-label=${this.t('settings.webTextSize')}
        ?disabled=${setting?.locked !== false}
        @change=${(event: Event) => {
          const select = event.target;
          if (select instanceof HTMLSelectElement) {
            void this.client?.set('fonts.size', Number(select.value));
          }
        }}
      >
        ${sizes.map(
          (size) =>
            html`<option value=${String(size)} ?selected=${size === value}>${label(size)}</option>`,
        )}
      </select>
    </div>`;
  }

  /** The zoom of sites without a zoom of their own. */
  private renderPageZoom(): TemplateResult {
    const setting = this.client?.get('zoom.default');
    const value = typeof setting?.value === 'number' ? setting.value : 1;
    const format = new Intl.NumberFormat(this.i18n?.language, { style: 'percent' });
    return html`<div class="row">
      <span class="label">
        <span>${this.t('settings.pageZoom')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${this.t('settings.pageZoomNote')}</span>`
        }
      </span>
      <select
        aria-label=${this.t('settings.pageZoom')}
        ?disabled=${setting?.locked !== false}
        @change=${(event: Event) => {
          const select = event.target;
          if (select instanceof HTMLSelectElement) {
            void this.client?.set('zoom.default', Number(select.value));
          }
        }}
      >
        ${zoomFactors.map(
          (factor) =>
            html`<option value=${String(factor)} ?selected=${factor === value}>
              ${format.format(factor)}
            </option>`,
        )}
      </select>
    </div>`;
  }

  /**
   * After how long tabs that are not used go to sleep, while they do: the times of the policy
   * from 5 minutes on, and 30 seconds only while a policy or the settings file sets it.
   */
  private renderTabSleepAfter(): TemplateResult {
    const setting = this.client?.get('tabs.sleepAfter');
    const value = typeof setting?.value === 'number' ? setting.value : 3600;
    const offered: readonly number[] = sleepAfterChoices;
    const times = offered.includes(value) ? offered : [value, ...offered];
    const label = (seconds: number): string => {
      const [unit, count] =
        seconds < 60
          ? (['second', seconds] as const)
          : seconds < 3600
            ? (['minute', seconds / 60] as const)
            : (['hour', seconds / 3600] as const);
      return new Intl.NumberFormat(this.i18n?.language, {
        style: 'unit',
        unit,
        unitDisplay: 'long',
      }).format(count);
    };
    const on = this.client?.get('tabs.sleep')?.value !== false;
    return html`<div class="row">
      <span class="label">
        <span>${this.t('settings.tabSleepAfter')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${this.t('settings.tabSleepAfterNote')}</span>`
        }
      </span>
      <select
        aria-label=${this.t('settings.tabSleepAfter')}
        ?disabled=${setting?.locked !== false || !on}
        @change=${(event: Event) => {
          const select = event.target;
          if (select instanceof HTMLSelectElement) {
            void this.client?.set('tabs.sleepAfter', Number(select.value));
          }
        }}
      >
        ${times.map(
          (seconds) =>
            html`<option value=${String(seconds)} ?selected=${seconds === value}>
              ${label(seconds)}
            </option>`,
        )}
      </select>
    </div>`;
  }

  /** The fonts of web pages that name none; an empty field keeps the default. */
  private renderWebFonts(): TemplateResult {
    const setting = this.client?.get('fonts.web');
    const fonts = typeof setting?.value === 'object' && setting.value !== null ? setting.value : {};
    const disabled = setting?.locked !== false;
    const field = (name: 'standard' | 'serif' | 'sansSerif' | 'fixed'): TemplateResult => {
      const value: unknown = Reflect.get(fonts, name);
      return html`<label class="font">
        <span>${this.t(`settings.webFont.${name}`)}</span>
        <input
          type="text"
          spellcheck="false"
          autocomplete="off"
          maxlength="64"
          placeholder=${this.t('settings.webFontDefault')}
          .value=${typeof value === 'string' ? value : ''}
          ?disabled=${disabled}
          @change=${(event: Event) => void this.setWebFont(name, event)}
        />
      </label>`;
    };
    return html`<div class="row stack">
      <span class="label">
        <span>${this.t('settings.webFonts')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${this.t('settings.webFontsNote')}</span>`
        }
      </span>
      <div class="fonts">
        ${field('standard')}${field('serif')}${field('sansSerif')}${field('fixed')}
      </div>
      ${
        this.webFontError
          ? html`<span class="error" role="alert">${this.t('settings.fontInvalid')}</span>`
          : nothing
      }
    </div>`;
  }

  private async setWebFont(
    name: 'standard' | 'serif' | 'sansSerif' | 'fixed',
    event: Event,
  ): Promise<void> {
    const input = event.target;
    const current = this.client?.get('fonts.web')?.value;
    if (!(input instanceof HTMLInputElement) || typeof current !== 'object' || current === null) {
      return;
    }
    const value = { ...current, [name]: input.value.trim() };
    this.webFontError = !(await this.client?.set('fonts.web', value));
  }

  /** The folder of downloads, which only the system's dialog changes. */
  private renderDownloadFolder(): TemplateResult {
    const setting = this.client?.get('downloads.folder');
    const folder = typeof setting?.value === 'string' ? setting.value : '';
    return html`<div class="row">
      <span class="label">
        <span>${this.t('settings.downloadFolder')}</span>
        <span class="note path">
          ${folder === '' ? this.t('settings.downloadFolderSystem') : folder}
        </span>
        ${this.managedNote(setting)}
      </span>
      <button
        type="button"
        ?disabled=${setting?.locked !== false}
        @click=${() => void this.bridge?.invoke('settings.chooseDownloadFolder', {})}
      >
        ${this.t('settings.downloadFolderChange')}
      </button>
    </div>`;
  }

  /** The buttons next to the address bar: which ones show, and in which order. */
  private renderToolbar(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('toolbar.items');
    const shown = Array.isArray(setting?.value)
      ? setting.value.filter((item): item is ToolbarItem =>
          toolbarItems.some((known) => known === item),
        )
      : [...toolbarItems];
    const items = [...shown, ...toolbarItems.filter((item) => !shown.includes(item))];
    const disabled = setting?.locked !== false;
    const save = (next: readonly ToolbarItem[]): void =>
      void this.client?.set('toolbar.items', next);
    const move = (item: ToolbarItem, step: -1 | 1): void => {
      const next = [...shown];
      const index = next.indexOf(item);
      const other = index + step;
      if (index < 0 || other < 0 || other >= next.length) return;
      [next[index], next[other]] = [next[other] ?? item, item];
      // The focus stays with the item that moved, so that the same button moves it on.
      this.toolbarFocus = { item, index: other, step };
      void this.client?.set('toolbar.items', next).then((saved) => {
        if (!saved) this.toolbarFocus = undefined;
      });
    };
    return html`<div class="row stack">
      <span class="label">
        <span id="toolbar-items">${t('settings.toolbar')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${t('settings.toolbarNote')}</span>`
        }
      </span>
      <ul class="sites toolbar-items" aria-labelledby="toolbar-items">
        ${repeat(
          items,
          (item) => item,
          (item) => {
            const name = t(`settings.toolbar.${item}`);
            const index = shown.indexOf(item);
            return html`<li data-item=${item}>
              <label>
                <input
                  type="checkbox"
                  .checked=${index >= 0}
                  ?disabled=${disabled}
                  @change=${(event: Event) => {
                    const box = event.target;
                    if (!(box instanceof HTMLInputElement)) return;
                    save(box.checked ? [...shown, item] : shown.filter((other) => other !== item));
                  }}
                />
                ${name}
              </label>
              <span class="buttons">
                <button
                  type="button"
                  aria-label=${t('settings.toolbarUp', { item: name })}
                  ?disabled=${disabled || index <= 0}
                  @click=${() => move(item, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label=${t('settings.toolbarDown', { item: name })}
                  ?disabled=${disabled || index < 0 || index >= shown.length - 1}
                  @click=${() => move(item, 1)}
                >
                  ↓
                </button>
              </span>
            </li>`;
          },
        )}
      </ul>
    </div>`;
  }

  /** Focuses the button that moved a toolbar item once the list shows the item in its new place. */
  private focusMovedToolbarItem(): void {
    const focus = this.toolbarFocus;
    const value = this.client?.get('toolbar.items')?.value;
    if (focus === undefined || !Array.isArray(value) || value.indexOf(focus.item) !== focus.index) {
      return;
    }
    this.toolbarFocus = undefined;
    const [left, right] = this.renderRoot.querySelectorAll<HTMLButtonElement>(
      `.toolbar-items [data-item="${focus.item}"] button`,
    );
    const target = focus.step < 0 ? left : right;
    (target?.disabled === true ? (focus.step < 0 ? right : left) : target)?.focus();
  }

  /** The background of the new tab page: none, a color, a gradient or an image. */
  private renderNewTabBackground(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('newtab.background');
    const disabled = setting?.locked !== false;
    const value: unknown = setting?.value;
    const kind =
      typeof value === 'object' && value !== null && typeof Reflect.get(value, 'kind') === 'string'
        ? String(Reflect.get(value, 'kind'))
        : 'none';
    const color = (name: string, fallback: string): string => {
      const chosen: unknown =
        typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined;
      return typeof chosen === 'string' ? chosen : fallback;
    };
    const set = (background: Record<string, string>): void => {
      this.imageError = false;
      void this.client?.set('newtab.background', background);
    };
    const field = (
      name: 'color' | 'from' | 'to',
      label: MessageKey,
      fallback: string,
    ): TemplateResult =>
      html`<label class="background-color">
        <span>${t(label)}</span>
        <input
          type="color"
          .value=${color(name, fallback)}
          ?disabled=${disabled}
          @change=${(event: Event) => {
            const input = event.target;
            if (!(input instanceof HTMLInputElement)) return;
            if (kind === 'gradient') {
              set({
                kind: 'gradient',
                from: name === 'from' ? input.value : color('from', '#3a6ea5'),
                to: name === 'to' ? input.value : color('to', '#2e8b57'),
              });
            } else {
              set({ kind: 'color', color: input.value });
            }
          }}
        />
      </label>`;
    return html`<div class="row stack">
      ${this.renderLabel('settings.newTabBackground', setting)}
      <span class="note">${t('settings.newTabBackgroundNote')}</span>
      <div class="segments" role="radiogroup" aria-label=${t('settings.newTabBackground')}>
        ${(['none', 'color', 'gradient', 'image'] as const).map(
          (option) =>
            html`<label>
              <input
                type="radio"
                name="newtab-background"
                .checked=${live(kind === option)}
                ?disabled=${disabled}
                @change=${() => {
                  if (option === 'none') set({ kind: 'none' });
                  else if (option === 'color')
                    set({ kind: 'color', color: color('color', '#3a6ea5') });
                  else if (option === 'gradient')
                    set({
                      kind: 'gradient',
                      from: color('from', '#3a6ea5'),
                      to: color('to', '#2e8b57'),
                    });
                  else void this.chooseNewTabImage();
                }}
              />${t(`settings.newTabBackground.${option}`)}
            </label>`,
        )}
      </div>
      ${kind === 'color' ? field('color', 'settings.newTabBackgroundColor', '#3a6ea5') : nothing}
      ${
        kind === 'gradient'
          ? html`${field('from', 'settings.newTabBackgroundFrom', '#3a6ea5')}
            ${field('to', 'settings.newTabBackgroundTo', '#2e8b57')}`
          : nothing
      }
      ${
        kind === 'image'
          ? html`<button
              type="button"
              ?disabled=${disabled}
              @click=${() => void this.chooseNewTabImage()}
            >
              ${t('settings.newTabBackgroundChoose')}
            </button>`
          : nothing
      }
      ${
        this.imageError
          ? html`<span class="error" role="alert">${t('settings.newTabBackgroundInvalid')}</span>`
          : nothing
      }
    </div>`;
  }

  private async chooseNewTabImage(): Promise<void> {
    this.imageError = false;
    const result = await this.bridge?.invoke('settings.chooseNewTabImage', {});
    this.imageError =
      typeof result === 'object' && result !== null && Reflect.get(result, 'error') === 'invalid';
    // Without an image, the radio buttons show the background that stays; live() makes them
    // drop the click that opened the dialog.
    this.requestUpdate();
  }

  /** The tiles of the new tab page, with a way to add and to remove them. */
  private renderTiles(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('newtab.tiles');
    const tiles = Array.isArray(setting?.value)
      ? setting.value.filter(
          (tile): tile is { title: string; url: string } =>
            typeof tile === 'object' &&
            tile !== null &&
            typeof Reflect.get(tile, 'title') === 'string' &&
            typeof Reflect.get(tile, 'url') === 'string',
        )
      : [];
    const disabled = setting?.locked !== false;
    return html`<div class="row stack">
      <span class="label">
        <span id="newtab-tiles">${t('settings.newTabTiles')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${t('settings.newTabTilesNote')}</span>`
        }
      </span>
      ${
        tiles.length === 0
          ? nothing
          : html`<ul class="sites" aria-labelledby="newtab-tiles">
              ${tiles.map(
                (tile, index) =>
                  html`<li>
                    <span>${tile.title}</span>
                    <span class="keyword">${tile.url}</span>
                    <button
                      ?disabled=${disabled}
                      aria-label=${t('settings.newTabTileRemove', { tile: tile.title })}
                      @click=${() =>
                        void this.client?.set(
                          'newtab.tiles',
                          tiles.filter((_tile, other) => other !== index),
                        )}
                    >
                      ${t('settings.remove')}
                    </button>
                  </li>`,
              )}
            </ul>`
      }
      <form class="add-tile" @submit=${(event: SubmitEvent) => void this.addTile(event, tiles)}>
        <input
          type="text"
          name="title"
          autocomplete="off"
          maxlength="64"
          aria-label=${t('settings.newTabTileTitle')}
          placeholder=${t('settings.newTabTileTitle')}
          ?disabled=${disabled || tiles.length >= 12}
        />
        <input
          type="text"
          inputmode="url"
          name="url"
          autocomplete="off"
          spellcheck="false"
          aria-label=${t('settings.newTabTileAddress')}
          placeholder="https://example.com"
          ?disabled=${disabled || tiles.length >= 12}
        />
        <button type="submit" ?disabled=${disabled || tiles.length >= 12}>
          ${t('settings.add')}
        </button>
      </form>
      ${
        this.tileError
          ? html`<span class="error" role="alert">${t('settings.addressInvalid')}</span>`
          : nothing
      }
    </div>`;
  }

  private async addTile(
    event: SubmitEvent,
    tiles: readonly { title: string; url: string }[],
  ): Promise<void> {
    // The page cannot submit forms; it saves the setting instead.
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const field = (name: string): string => {
      const input = form.elements.namedItem(name);
      return input instanceof HTMLInputElement ? input.value.trim() : '';
    };
    const url = webAddressOf(field('url'));
    const title = field('title') || (url === undefined ? '' : new URL(url).hostname);
    const saved =
      url !== undefined &&
      (await this.client?.set('newtab.tiles', [...tiles, { title, url }])) === true;
    this.tileError = !saved;
    if (saved) form.reset();
  }

  /**
   * DNS over HTTPS: with the provider of the system, with a provider from the list or another
   * service, or off.
   */
  private renderSecureDns(): TemplateResult {
    const t = this.t;
    const mode = this.client?.get('network.secureDns');
    const templates = this.client?.get('network.secureDnsTemplates');
    const template = typeof templates?.value === 'string' ? templates.value : '';
    const provider = secureDnsProviders.find((known) => known.template === template);
    // Choosing another service shows its field at once, also before it has an address.
    const selected = this.customDns
      ? 'custom'
      : mode?.value === 'off'
        ? 'off'
        : mode?.value !== 'secure' || template === ''
          ? 'automatic'
          : (provider?.template ?? 'custom');
    const locked = mode?.locked !== false || templates?.locked !== false;
    const choose = async (value: string): Promise<void> => {
      this.dnsError = false;
      this.customDns = value === 'custom';
      if (value === 'custom') return;
      // The services first, so that the browser never runs only DNS over HTTPS without one.
      await this.client?.set(
        'network.secureDnsTemplates',
        value === 'off' || value === 'automatic' ? '' : value,
      );
      await this.client?.set(
        'network.secureDns',
        value === 'off' ? 'off' : value === 'automatic' ? 'automatic' : 'secure',
      );
    };
    return html`<div class="row">
        <span class="label">
          <span>${t('settings.secureDns')}</span>
          ${
            this.isManaged(mode, templates)
              ? this.managedNote(mode, templates)
              : html`<span class="note">${t('settings.secureDnsNote')}</span>`
          }
        </span>
        <select
          aria-label=${t('settings.secureDns')}
          ?disabled=${locked}
          @change=${(event: Event) => {
            const select = event.target;
            if (select instanceof HTMLSelectElement) void choose(select.value);
          }}
        >
          <option value="automatic" ?selected=${selected === 'automatic'}>
            ${t('settings.secureDnsAutomatic')}
          </option>
          ${secureDnsProviders.map(
            (known) =>
              html`<option value=${known.template} ?selected=${selected === known.template}>
                ${known.name}
              </option>`,
          )}
          <option value="custom" ?selected=${selected === 'custom'}>
            ${t('settings.secureDnsCustom')}
          </option>
          <option value="off" ?selected=${selected === 'off'}>${t('settings.secureDnsOff')}</option>
        </select>
      </div>
      ${
        selected === 'custom'
          ? html`<form
              class="row add-site"
              @submit=${(event: SubmitEvent) => void this.setCustomDns(event)}
            >
              <input
                type="text"
                inputmode="url"
                name="template"
                autocomplete="off"
                spellcheck="false"
                aria-label=${t('settings.secureDnsTemplate')}
                placeholder="https://dns.example/dns-query"
                .value=${provider === undefined ? template : ''}
                ?disabled=${locked}
              />
              <button type="submit" ?disabled=${locked}>${t('settings.save')}</button>
              ${
                this.dnsError
                  ? html`<span class="error" role="alert">${t('settings.secureDnsInvalid')}</span>`
                  : nothing
              }
            </form>`
          : nothing
      }`;
  }

  private async setCustomDns(event: SubmitEvent): Promise<void> {
    // The page cannot submit forms; it asks the browser instead.
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const field = form.elements.namedItem('template');
    const value = field instanceof HTMLInputElement ? field.value.trim() : '';
    if (value === '' || !areSecureDnsTemplates(value)) {
      this.dnsError = true;
      return;
    }
    const saved = (await this.client?.set('network.secureDnsTemplates', value)) === true;
    this.dnsError = !saved;
    if (saved) {
      await this.client?.set('network.secureDns', 'secure');
      this.customDns = false;
    }
  }

  /**
   * Loads the shortcuts of every command, as the window uses them, for the value of the
   * setting and of the switches of the command palette, split view and the workspaces, whose
   * commands have none while they are off: once, and again after one of them changed.
   */
  private loadShortcuts(): void {
    const value = JSON.stringify([
      this.client?.get('keys.shortcuts')?.value ?? null,
      this.client?.get('commandPalette.enabled')?.value ?? null,
      this.client?.get('splitView.enabled')?.value ?? null,
      this.client?.get('workspaces.enabled')?.value ?? null,
    ]);
    if (value === this.shortcutsLoaded) return;
    this.shortcutsLoaded = value;
    void this.bridge?.invoke('settings.getShortcuts', {}).then(
      (result) => {
        if (isShortcutList(result)) this.shortcuts = result;
      },
      () => {
        // Asked too often; the next change of the settings asks again.
        this.shortcutsLoaded = undefined;
      },
    );
  }

  /**
   * A command with its shortcuts, a way to record another and to go back to the default. The
   * shortcuts that the system gives the command come last; they stay as they are.
   */
  private renderShortcut(command: WindowCommand): TemplateResult {
    const t = this.t;
    const entry = this.shortcuts?.commands.find((known) => known.command === command);
    const mac = this.shortcuts?.mac ?? false;
    const name = t(commandNameKey(command, this.sideTabs()));
    const note = this.shortcutNote?.command === command ? this.shortcutNote : undefined;
    const locked = this.client?.get('keys.shortcuts')?.locked !== false;
    const shown = entry === undefined ? [] : [...entry.shortcuts, ...entry.system];
    const system = entry?.system[0];
    return html`<div class="row shortcut" data-command=${command}>
        <span class="label">
          <span>${name}</span>
          ${
            system === undefined
              ? nothing
              : html`<span class="note">
                  ${t('settings.shortcutSystem', {
                    shortcut: displayShortcut(system, mac, keyNamesOf(this.t)),
                  })}
                </span>`
          }
        </span>
        <span class="keys">
          ${
            shown.length === 0
              ? html`<span class="note">${t('settings.shortcutNone')}</span>`
              : shown.map(
                  (shortcut) =>
                    html`<kbd>${displayShortcut(shortcut, mac, keyNamesOf(this.t))}</kbd>`,
                )
          }
        </span>
        <span class="buttons">
          <button
            type="button"
            aria-label=${t('settings.shortcutChange', { command: name })}
            ?disabled=${locked}
            @click=${() => void this.recordShortcut(command)}
          >
            ${this.recording === command ? t('settings.shortcutPress') : t('settings.shortcutChangeShort')}
          </button>
          ${
            entry?.changed === true
              ? html`<button
                  type="button"
                  aria-label=${t('settings.shortcutReset', { command: name })}
                  ?disabled=${locked}
                  @click=${() => void this.setShortcut(command, undefined)}
                >
                  ${t('settings.shortcutResetShort')}
                </button>`
              : nothing
          }
        </span>
      </div>
      ${note === undefined ? nothing : this.renderShortcutNote(note, name, mac)}`;
  }

  private renderShortcutNote(note: ShortcutNote, name: string, mac: boolean): TemplateResult {
    const t = this.t;
    if (note.other !== undefined) {
      const other = note.other;
      return html`<p class="row note" role="alert">
        ${t('settings.shortcutTaken', {
          shortcut: displayShortcut(note.shortcut, mac, keyNamesOf(this.t)),
          command: t(commandNameKey(other, this.sideTabs())),
        })}
        <button type="button" @click=${() => void this.setShortcut(note.command, [note.shortcut])}>
          ${t('settings.shortcutUseHere', { command: name })}
        </button>
      </p>`;
    }
    const problem = note.problem ?? 'text';
    return html`<p class="row note problem" role="alert">
      ${t(problem === 'text' && mac ? 'settings.shortcutProblem.textMac' : `settings.shortcutProblem.${problem}`)}
    </p>`;
  }

  /** Goes back to the default shortcuts of every command. */
  private renderShortcutsReset(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('keys.shortcuts');
    const changed =
      typeof setting?.value === 'object' &&
      setting.value !== null &&
      Object.keys(setting.value).length > 0;
    return html`<div class="row">
      <span class="label">
        <span>${t('settings.shortcutsResetAll')}</span>
        <span class="note">${t('settings.shortcutsNote')}</span>
      </span>
      <button
        type="button"
        ?disabled=${setting?.locked !== false || !changed}
        @click=${() => void this.client?.set('keys.shortcuts', {})}
      >
        ${t('settings.shortcutsResetAllShort')}
      </button>
    </div>`;
  }

  /** Starts waiting for the keys of a new shortcut of a command. */
  private async recordShortcut(command: WindowCommand): Promise<void> {
    this.shortcutNote = undefined;
    try {
      await this.bridge?.invoke('settings.recordShortcut', {});
    } catch {
      // The browser refused to wait, for example after many clicks in a row.
      return;
    }
    // The browser waits for the keys now, and the button says so.
    this.recording = command;
  }

  /** Takes the keys that the browser recorded for the command that waits, if they can be one. */
  private async takeShortcut(payload: unknown): Promise<void> {
    const command = this.recording;
    this.recording = undefined;
    if (command === undefined || typeof payload !== 'object' || payload === null) return;
    const shortcut: unknown = Reflect.get(payload, 'shortcut');
    if (typeof shortcut !== 'string') return;
    const problem: unknown = Reflect.get(payload, 'problem');
    if (problem === 'text' || problem === 'altgr' || problem === 'system') {
      this.shortcutNote = { command, shortcut, problem };
      return;
    }
    const other = this.shortcuts?.commands.find(
      (entry) => entry.command !== command && entry.shortcuts.includes(shortcut),
    );
    if (other !== undefined) {
      this.shortcutNote = { command, shortcut, other: other.command };
      return;
    }
    await this.setShortcut(command, [shortcut]);
  }

  /**
   * Gives a command its own shortcuts, or its default ones again. A shortcut that another
   * command has moves: that command keeps the rest of its own shortcuts.
   */
  private async setShortcut(
    command: WindowCommand,
    shortcuts: readonly string[] | undefined,
  ): Promise<void> {
    this.shortcutNote = undefined;
    const setting = this.client?.get('keys.shortcuts');
    const current =
      typeof setting?.value === 'object' && setting.value !== null ? setting.value : {};
    // Other commands' own shortcuts give up the ones that move here; their defaults give way
    // by themselves, and come back when this command is reset.
    const moved = shortcuts ?? [];
    const next: Record<string, unknown> = {};
    for (const [known, list] of Object.entries(current)) {
      if (known === command) continue;
      next[known] = Array.isArray(list)
        ? list.filter((shortcut: unknown) => !moved.includes(String(shortcut)))
        : list;
    }
    const saved = await this.client?.set(
      'keys.shortcuts',
      shortcuts === undefined ? next : { ...next, [command]: shortcuts },
    );
    if (saved === false) {
      this.shortcutNote = { command, shortcut: shortcuts?.[0] ?? '', problem: 'invalid' };
    }
  }

  /** Whether a command has shortcuts of people's own instead of its defaults. */
  private hasOwnShortcut(command: WindowCommand): boolean {
    const value = this.client?.get('keys.shortcuts')?.value;
    return typeof value === 'object' && value !== null && Object.hasOwn(value, command);
  }

  /** Whether the tab strip is at a side, where the tabs to the right of a tab are below it. */
  private sideTabs(): boolean {
    const position = this.client?.get('tabs.position')?.value;
    return position === 'left' || position === 'right';
  }

  /** Clearing the browsing data, with a question for the time range and the kinds of data. */
  private renderClearData(): TemplateResult {
    const t = this.t;
    const dialog = (): HTMLDialogElement | null => this.renderRoot.querySelector('#clear-data');
    return html`<div class="row">
        <span class="label">
          <span>${t('settings.clearData')}</span>
          <span class="note">${t('settings.clearDataNote')}</span>
        </span>
        <button
          type="button"
          @click=${() => {
            this.dataCleared = false;
            dialog()?.showModal();
          }}
        >
          ${t('settings.clearDataOpen')}
        </button>
      </div>
      ${
        this.dataCleared
          ? html`<p class="row note" role="status">${t('settings.clearDataDone')}</p>`
          : nothing
      }
      <dialog id="clear-data" aria-labelledby="clear-data-title">
        <form method="dialog" @submit=${(event: SubmitEvent) => void this.clearData(event)}>
          <h3 id="clear-data-title">${t('settings.clearData')}</h3>
          <label class="field">
            <span>${t('settings.clearDataRange')}</span>
            <select name="range">
              ${(['hour', 'day', 'week', 'month', 'all'] as const).map(
                (range) =>
                  html`<option value=${range} ?selected=${range === 'hour'}>
                    ${t(`settings.clearDataRange.${range}`)}
                  </option>`,
              )}
            </select>
          </label>
          <label class="check">
            <input type="checkbox" name="history" checked />
            ${t('settings.clearDataHistory')}
          </label>
          <label class="check">
            <input type="checkbox" name="cookies" checked />
            ${t('settings.clearDataCookies')}
          </label>
          <label class="check">
            <input type="checkbox" name="cache" checked />
            ${t('settings.clearDataCache')}
          </label>
          <p class="note">${t('settings.clearDataAll')}</p>
          <div class="buttons">
            <button type="button" @click=${() => dialog()?.close()}>${t('settings.cancel')}</button>
            <button type="submit" class="primary">${t('settings.clearDataConfirm')}</button>
          </div>
        </form>
      </dialog>`;
  }

  private async clearData(event: SubmitEvent): Promise<void> {
    // The page cannot submit forms; it asks the browser instead.
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const checked = (name: string): boolean => {
      const box = form.elements.namedItem(name);
      return box instanceof HTMLInputElement && box.checked;
    };
    const select = form.elements.namedItem('range');
    const range = select instanceof HTMLSelectElement ? select.value : 'hour';
    this.renderRoot.querySelector<HTMLDialogElement>('#clear-data')?.close();
    await this.bridge?.invoke('settings.clearData', {
      range,
      history: checked('history'),
      cookies: checked('cookies'),
      cache: checked('cache'),
    });
    this.dataCleared = true;
  }

  /** The language of the browser, which takes effect after a restart. */
  private renderLanguage(): TemplateResult {
    const setting = this.client?.get('i18n.language');
    const value = typeof setting?.value === 'string' ? setting.value : 'system';
    return html`<div class="row">
      <span class="label">
        <span>${this.t('settings.language')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">
                ${this.t(setting?.restart === true ? 'settings.restartNote' : 'settings.languageNote')}
              </span>`
        }
      </span>
      <select
        aria-label=${this.t('settings.language')}
        ?disabled=${setting?.locked !== false}
        @change=${(event: Event) => {
          const select = event.target;
          if (select instanceof HTMLSelectElement)
            void this.client?.set('i18n.language', select.value);
        }}
      >
        <option value="system" ?selected=${value === 'system'}>
          ${this.t('settings.language.system')}
        </option>
        ${
          // A language that a policy sets without a translation shows as its code.
          value !== 'system' && !Object.hasOwn(catalogs, value)
            ? html`<option value=${value} selected>${value}</option>`
            : nothing
        }
        ${Object.keys(catalogs).map(
          (code) =>
            html`<option value=${code} lang=${code} ?selected=${value === code}>
              ${languageName(code)}
            </option>`,
        )}
      </select>
    </div>`;
  }

  private renderSearch(): TemplateResult {
    const setting = this.client?.get('search.urlTemplate');
    const disabled = setting?.locked !== false;
    const engine = this.engineId();
    const custom = this.customSearch || engine === 'custom';
    return html`<div class="row">
        ${this.renderLabel('settings.searchEngine', setting)}
        <select
          aria-label=${this.t('settings.searchEngine')}
          ?disabled=${disabled}
          @change=${(event: Event) => void this.chooseEngine(event)}
        >
          ${searchEngines.map(
            (option) =>
              html`<option value=${option.id} ?selected=${!custom && engine === option.id}>
                ${option.name}
              </option>`,
          )}
          ${this.customEngines().map(
            (option) =>
              html`<option
                value=${`engine:${option.keyword}`}
                ?selected=${!custom && engine === `engine:${option.keyword}`}
              >
                ${option.name}
              </option>`,
          )}
          <option value="custom" ?selected=${custom}>
            ${this.t('settings.searchEngine.custom')}
          </option>
        </select>
      </div>
      ${
        custom
          ? html`<div class="row stack">
              <label class="label" for="search-url">
                <span>${this.t('settings.searchUrl')}</span>
                <span class="note">${this.t('settings.searchUrlHint')}</span>
              </label>
              <input
                id="search-url"
                type="url"
                spellcheck="false"
                .value=${
                  engine === 'custom' && typeof setting?.value === 'string' ? setting.value : ''
                }
                ?disabled=${disabled}
                aria-invalid=${this.searchError ? 'true' : 'false'}
                @change=${(event: Event) => void this.setSearchUrl(event)}
              />
              ${
                this.searchError
                  ? html`<span class="error" role="alert"
                      >${this.t('settings.searchUrlInvalid')}</span
                    >`
                  : nothing
              }
            </div>`
          : nothing
      }`;
  }

  private engineId(): string {
    const value = this.client?.get('search.urlTemplate')?.value;
    const added = this.customEngines().find((engine) => engine.url === value);
    return (
      searchEngines.find((engine) => engine.searchUrl === value)?.id ??
      (added === undefined ? 'custom' : `engine:${added.keyword}`)
    );
  }

  /** The search engines that someone added, as the setting holds them. */
  private customEngines(): CustomSearchEngine[] {
    const value = this.client?.get('search.engines')?.value;
    return Array.isArray(value)
      ? value.filter(
          (engine): engine is CustomSearchEngine =>
            typeof engine === 'object' &&
            engine !== null &&
            typeof Reflect.get(engine, 'name') === 'string' &&
            typeof Reflect.get(engine, 'keyword') === 'string' &&
            typeof Reflect.get(engine, 'url') === 'string',
        )
      : [];
  }

  /** The engines and their keywords, with a way to add and to remove engines. */
  private renderSearchEngines(): TemplateResult {
    const t = this.t;
    const setting = this.client?.get('search.engines');
    const added = this.customEngines();
    const disabled = setting?.locked !== false;
    return html`<div class="row stack">
      <span class="label">
        <span id="search-engines">${t('settings.searchEngines')}</span>
        ${
          this.isManaged(setting)
            ? this.managedNote(setting)
            : html`<span class="note">${t('settings.searchEnginesNote')}</span>`
        }
      </span>
      <ul class="sites engines" aria-labelledby="search-engines">
        ${searchEngines.map(
          (engine) =>
            html`<li>
              <span>${engine.name}</span>
              <span class="keyword">${engine.keyword}</span>
            </li>`,
        )}
        ${added.map(
          (engine) =>
            html`<li>
              <span>${engine.name}</span>
              <span class="keyword">${engine.keyword}</span>
              <button
                ?disabled=${disabled}
                aria-label=${t('settings.searchEngineRemove', { name: engine.name })}
                @click=${() =>
                  void this.client?.set(
                    'search.engines',
                    added.filter((other) => other.keyword !== engine.keyword),
                  )}
              >
                ${t('settings.remove')}
              </button>
            </li>`,
        )}
      </ul>
      <form class="add-engine" @submit=${(event: SubmitEvent) => void this.addEngine(event, added)}>
        <input
          type="text"
          name="name"
          autocomplete="off"
          aria-label=${t('settings.searchEngineName')}
          placeholder=${t('settings.searchEngineName')}
          ?disabled=${disabled}
        />
        <input
          type="text"
          name="keyword"
          autocomplete="off"
          spellcheck="false"
          aria-label=${t('settings.searchEngineKeyword')}
          placeholder=${t('settings.searchEngineKeyword')}
          ?disabled=${disabled}
        />
        <input
          type="text"
          inputmode="url"
          name="url"
          autocomplete="off"
          spellcheck="false"
          aria-label=${t('settings.searchEngineAddress')}
          placeholder="https://search.example/?q=%s"
          ?disabled=${disabled}
        />
        <button type="submit" ?disabled=${disabled}>${t('settings.add')}</button>
      </form>
      ${
        this.engineError
          ? html`<span class="error" role="alert">${t('settings.searchEngineInvalid')}</span>`
          : nothing
      }
    </div>`;
  }

  private async addEngine(event: SubmitEvent, added: readonly CustomSearchEngine[]): Promise<void> {
    // The page cannot submit forms; it saves the setting instead.
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const field = (name: string): string => {
      const input = form.elements.namedItem(name);
      return input instanceof HTMLInputElement ? input.value.trim() : '';
    };
    const engine = { name: field('name'), keyword: field('keyword'), url: field('url') };
    const taken = searchEngines.some(
      (other) => other.keyword.toLowerCase() === engine.keyword.toLowerCase(),
    );
    const saved = !taken && (await this.client?.set('search.engines', [...added, engine])) === true;
    this.engineError = !saved;
    if (saved) form.reset();
  }

  /** Whether `!bangs` search their sites, with the list of them. */
  private renderBangs(): TemplateResult {
    const setting = this.client?.get('search.bangs');
    return html`${this.renderToggle('search.bangs', 'settings.bangs', 'settings.bangsNote')}
      <details class="bangs">
        <summary>${this.t('settings.bangsAll')}</summary>
        <ul>
          ${bangs.map(
            (site) => html`<li><span class="keyword">!${site.bang}</span> ${site.name}</li>`,
          )}
        </ul>
      </details>
      ${setting === undefined ? nothing : nothing}`;
  }

  private async chooseEngine(event: Event): Promise<void> {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement)) {
      return;
    }
    const url =
      searchEngines.find((option) => option.id === select.value)?.searchUrl ??
      this.customEngines().find((option) => `engine:${option.keyword}` === select.value)?.url;
    this.customSearch = url === undefined;
    this.searchError = false;
    if (url !== undefined) {
      await this.client?.set('search.urlTemplate', url);
    }
  }

  private async setSearchUrl(event: Event): Promise<void> {
    const input = event.target;
    if (input instanceof HTMLInputElement && this.client !== undefined) {
      this.searchError = !(await this.client.set('search.urlTemplate', input.value.trim()));
    }
  }
}

/**
 * The host name of what someone typed as a site, such as `example.com` for
 * `https://www.example.com/page` without its `www.`; `undefined` when it is no site name.
 * @param input - The text of the field.
 */
/** The note of a setting whose value of the organization does not apply, by the reason. */
const policyIgnoredNotes = {
  invalid: 'settings.policyIgnored.invalid',
  'not-allowed-as-recommended': 'settings.policyIgnored.recommended',
  'sensitive-requires-machine': 'settings.policyIgnored.machine',
} as const satisfies Record<NonNullable<SettingView['policyIgnored']>['state'], MessageKey>;

/** The shortcuts of every command, as the browser tells them. */
interface ShortcutList {
  readonly mac: boolean;
  readonly commands: readonly {
    readonly command: WindowCommand;
    readonly shortcuts: readonly string[];
    /** The shortcuts that the system gives the command besides, which stay as they are. */
    readonly system: readonly string[];
    readonly changed: boolean;
  }[];
}

/** A shortcut that was not taken: why, or which command has it. */
interface ShortcutNote {
  readonly command: WindowCommand;
  readonly shortcut: string;
  /** Why the keys cannot be the shortcut, or that the setting refused them. */
  readonly problem?: 'text' | 'altgr' | 'system' | 'invalid';
  readonly other?: WindowCommand;
}

function isShortcutList(value: unknown): value is ShortcutList {
  return (
    typeof value === 'object' &&
    value !== null &&
    'mac' in value &&
    typeof value.mac === 'boolean' &&
    'commands' in value &&
    Array.isArray(value.commands) &&
    value.commands.every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        'command' in entry &&
        windowCommands.some((command) => command === entry.command) &&
        'shortcuts' in entry &&
        Array.isArray(entry.shortcuts) &&
        entry.shortcuts.every((shortcut: unknown) => typeof shortcut === 'string') &&
        'system' in entry &&
        Array.isArray(entry.system) &&
        entry.system.every((shortcut: unknown) => typeof shortcut === 'string') &&
        'changed' in entry &&
        typeof entry.changed === 'boolean',
    )
  );
}

/** A color of a design token as `#rrggbb`, for a color field. */
function hexOf(color: string): string {
  const parsed = parseColor(color);
  return parsed === undefined ? '#808080' : hexFromOklch(parsed);
}

/** The WCAG contrast of two `#rrggbb` colors. */
function contrastOf(a: string, b: string): number {
  const [first, second] = [parseColor(a), parseColor(b)];
  return first === undefined || second === undefined ? 21 : contrastRatio(first, second);
}

/** The colors of a built-in theme as a custom theme, to start from. */
function hexTheme(id: ThemeId): CustomTheme {
  const palette = (mode: 'light' | 'dark'): CustomTheme['light'] =>
    Object.fromEntries(
      paletteTokens.map((token) => [token, hexOf(builtInThemes[id][mode][token])]),
    );
  return { light: palette('light'), dark: palette('dark') };
}

/** How the page draws a row of the settings index. */
interface RowView {
  readonly render: () => TemplateResult;
  /** Whether the row differs from its defaults, for a row that resets in its own way. */
  readonly changed?: () => boolean;
  /**
   * Sets the row back to its defaults, for a row that shares a setting with another row and
   * resets only its part of it; the page offers it while `changed` says so.
   */
  readonly reset?: () => void;
}

/** A row of the settings index with its view. */
type PageRow = SettingsRow & RowView;

/** A section of the settings index with the views of its rows. */
interface PageSection extends Omit<SettingsSection, 'rows'> {
  readonly rows: readonly PageRow[];
}

/**
 * The permissions that sites ask for, and whether they may open pop-ups without a click, which
 * people allow in the popover of the pop-up blocker, and their names on the page.
 */
const permissionLabels = {
  camera: 'settings.permission.camera',
  microphone: 'settings.permission.microphone',
  location: 'settings.permission.location',
  notifications: 'settings.permission.notifications',
  clipboard: 'settings.permission.clipboard',
  popups: 'settings.permission.popups',
} as const satisfies Record<string, MessageKey>;

type PermissionName = keyof typeof permissionLabels;

const permissionNames: readonly PermissionName[] = [
  'camera',
  'microphone',
  'location',
  'notifications',
  'clipboard',
  'popups',
];

/** The permissions of the row of site permissions; the pop-ups have a row of their own. */
const shownPermissions = permissionNames.filter((name) => name !== 'popups');

/** What the user decided for each site, by origin. */
type Decisions = Readonly<Record<string, Partial<Record<PermissionName, 'allow' | 'block'>>>>;

/** The decisions in the value of the setting `permissions.sites`, which main checked. */
function decisionsOf(value: unknown): Decisions {
  if (typeof value !== 'object' || value === null) return {};
  const sites: Record<string, Partial<Record<PermissionName, 'allow' | 'block'>>> = {};
  for (const [origin, decisions] of Object.entries(value)) {
    if (typeof decisions !== 'object' || decisions === null) continue;
    const kept: Partial<Record<PermissionName, 'allow' | 'block'>> = {};
    for (const name of permissionNames) {
      const decision: unknown = Reflect.get(decisions, name);
      if (decision === 'allow' || decision === 'block') kept[name] = decision;
    }
    sites[origin] = kept;
  }
  return sites;
}

/** The decisions without one of a site; a site without decisions leaves the list. */
function withoutDecision(sites: Decisions, origin: string, name: PermissionName): Decisions {
  const { [name]: _removed, ...rest } = sites[origin] ?? {};
  const { [origin]: _site, ...others } = sites;
  return Object.keys(rest).length === 0 ? others : { ...others, [origin]: rest };
}

/**
 * The decisions of every site without those about some permissions; a site without decisions
 * leaves the list.
 */
function withoutPermissions(sites: Decisions, names: readonly PermissionName[]): Decisions {
  const next: Record<string, Partial<Record<PermissionName, 'allow' | 'block'>>> = {};
  for (const [origin, decisions] of Object.entries(sites)) {
    const kept: Partial<Record<PermissionName, 'allow' | 'block'>> = {};
    for (const name of permissionNames) {
      const decision = decisions[name];
      if (decision !== undefined && !names.includes(name)) kept[name] = decision;
    }
    if (Object.keys(kept).length > 0) next[origin] = kept;
  }
  return next;
}

/** A web address that someone typed, with `https://` added when it has no scheme. */
function webAddressOf(input: string): string | undefined {
  const text = input.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return /^https?:$/.test(url.protocol) && url.hostname.includes('.') ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function hostOf(input: string): string | undefined {
  const text = input.trim().toLowerCase();
  let host = text;
  try {
    host = new URL(text.includes('://') ? text : `http://${text}`).hostname;
  } catch {
    return undefined;
  }
  host = host.replace(/^www\./, '');
  return /^[a-z0-9.:[\]-]{1,253}$/.test(host) && host.includes('.') ? host : undefined;
}
