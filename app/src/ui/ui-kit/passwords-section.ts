import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { passwordFieldLimits } from '../../shared/password-limits.ts';
import type { MessageKey, Translator } from '../i18n/i18n.ts';
import type { PageBridge } from './settings-client.ts';

/** A saved password as the list shows it. */
interface Item {
  readonly id: string;
  readonly origin: string;
  readonly username: string;
}

/** The answer of the browser to the list. */
interface Listing {
  readonly state: 'ready' | 'no-key-store' | 'unreadable';
  readonly privateWindow: boolean;
  readonly savingAllowed: boolean;
  /** Whether the system is Linux, whose key store is the keyring of the desktop. */
  readonly linux: boolean;
  readonly items: readonly Item[];
}

/** The entry that is being edited. */
interface Draft {
  readonly id: string;
  readonly origin: string;
  readonly username: string;
  readonly password: string;
  readonly note: string;
}

/** What the section tells after an action. */
interface Message {
  readonly text: string;
  readonly alert: boolean;
}

/** How long a shown password stays shown, in milliseconds. */
const showMs = 60_000;

/** The text of the field that an event came from. */
function fieldText(event: Event): string {
  const input = event.target;
  return input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement
    ? input.value
    : '';
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function isItem(value: unknown): value is Item {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['origin'] === 'string' &&
    typeof value['username'] === 'string'
  );
}

function listingOf(value: unknown): Listing | undefined {
  if (!isRecord(value) || !Array.isArray(value['items'])) return undefined;
  const state = value['state'];
  if (state !== 'ready' && state !== 'no-key-store' && state !== 'unreadable') return undefined;
  return {
    state,
    privateWindow: value['privateWindow'] === true,
    savingAllowed: value['savingAllowed'] !== false,
    linux: value['linux'] === true,
    items: value['items'].filter(isItem),
  };
}

function draftOf(value: unknown): Draft | undefined {
  if (!isRecord(value) || value['ok'] !== true || !isRecord(value['entry'])) return undefined;
  const { id, origin, username, password, note } = value['entry'];
  return typeof id === 'string' &&
    typeof origin === 'string' &&
    typeof username === 'string' &&
    typeof password === 'string' &&
    typeof note === 'string'
    ? { id, origin, username, password, note }
    : undefined;
}

/** The reason that a failed call gives, or `undefined` when it did not fail. */
function failureOf(value: unknown): string | undefined {
  if (!isRecord(value) || value['ok'] !== false) return undefined;
  return typeof value['error'] === 'string' ? value['error'] : 'failed';
}

/**
 * The passwords section of the settings page: the saved passwords with a search, each with
 * its buttons to show, copy, edit and delete it, and the import and export of CSV files. The
 * page never holds a password until someone shows or edits it; copying happens in the browser
 * process. Without a key store on the system, the section says why passwords are not saved.
 */
export class PasswordsSection extends LitElement {
  static override properties = {
    listing: { state: true },
    query: { state: true },
    shown: { state: true },
    draft: { state: true },
    pending: { state: true },
    message: { state: true },
    editError: { state: true },
    busy: { state: true },
  };

  /** Styles of the section, scoped to its shadow root. */
  static override styles = css`
    :host {
      display: block;
    }
    p {
      margin: 0 0 var(--space-3);
    }
    .note {
      color: var(--text-2);
    }
    .error {
      color: var(--danger);
    }
    .error:empty {
      display: none;
    }
    .tools {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
      margin-bottom: var(--space-3);
    }
    .tools input[type='search'] {
      flex: 1 1 200px;
    }
    input,
    textarea {
      box-sizing: border-box;
      min-height: var(--control-height);
      padding: 0 var(--space-2);
      border: 1px solid var(--border-1);
      border-radius: var(--radius-1);
      background: var(--surface-1);
      color: var(--text-1);
      font: inherit;
    }
    textarea {
      padding: var(--space-2);
      resize: vertical;
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      border: 1px solid var(--line-1);
      border-radius: var(--radius-2);
      background: var(--surface-1);
    }
    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-3);
      min-height: var(--row-height);
      padding: var(--space-2) var(--space-3);
    }
    li + li {
      border-top: 1px solid var(--line-1);
    }
    .name {
      flex: 1 1 200px;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    .name > * {
      overflow-wrap: anywhere;
    }
    .secret {
      font-family: var(--font-mono, monospace);
    }
    .buttons {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--space-2);
    }
    button {
      height: var(--control-height);
      padding: 0 var(--space-3);
      border: 1px solid var(--border-1);
      border-radius: var(--radius-1);
      background: var(--surface-1);
      color: var(--text-1);
      font: inherit;
    }
    button:hover:not(:disabled) {
      background: var(--surface-hover);
    }
    button:disabled {
      opacity: 0.5;
    }
    button.primary {
      border-color: var(--accent);
      background: var(--accent);
      color: var(--on-accent, #fff);
    }
    dialog {
      width: min(420px, calc(100vw - var(--space-5)));
      border: 1px solid var(--line-1);
      border-radius: var(--radius-2);
      background: var(--surface-raised);
      color: var(--text-1);
    }
    dialog::backdrop {
      background: rgb(0 0 0 / 30%);
    }
    dialog label {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      margin-bottom: var(--space-3);
    }
    dialog h3 {
      margin: 0 0 var(--space-3);
      font-size: var(--font-size-large);
    }
    :focus-visible {
      outline: 2px solid var(--focus-ring);
      outline-offset: 1px;
    }
  `;

  declare listing: Listing | undefined;
  declare query: string;
  /** The passwords that are shown, by id. */
  declare shown: ReadonlyMap<string, string>;
  declare draft: Draft | undefined;
  /** The entry that waits for the answer to the question to delete it. */
  declare pending: Item | undefined;
  declare message: Message | undefined;
  /** Why the edit could not be saved, which the dialog of the edit shows. */
  declare editError: string | undefined;
  declare busy: boolean;
  bridge: PageBridge | undefined;
  i18n: Translator | undefined;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor() {
    super();
    this.listing = undefined;
    this.query = '';
    this.shown = new Map();
    this.draft = undefined;
    this.pending = undefined;
    this.message = undefined;
    this.editError = undefined;
    this.busy = false;
  }

  protected override firstUpdated(): void {
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  private t(key: MessageKey, params?: Readonly<Record<string, string>>): string {
    return this.i18n?.t(key, params) ?? key;
  }

  private async load(): Promise<void> {
    const listing = listingOf(
      await this.bridge
        ?.invoke('settings.listPasswords', { query: this.query })
        .catch(() => undefined),
    );
    if (listing !== undefined) this.listing = listing;
  }

  private entryName(item: Item): string {
    const site = new URL(item.origin).host;
    return item.username === '' ? site : `${item.username} · ${site}`;
  }

  private action(key: MessageKey, item: Item): string {
    return this.t('passwords.label', { action: this.t(key), entry: this.entryName(item) });
  }

  private say(text: string, alert = false): void {
    this.message = { text, alert };
  }

  /** The text for a reason that a call gives. */
  private failure(error: string): string {
    const known: Readonly<Record<string, MessageKey>> = {
      invalid: 'passwords.error.invalid',
      duplicate: 'passwords.error.duplicate',
      missing: 'passwords.error.missing',
      file: 'passwords.error.file',
      tooLarge: 'passwords.error.tooLarge',
      private: 'passwords.error.private',
      policy: 'passwords.error.policy',
      // Only a keyring of Linux is missing for good; elsewhere, the key store refused.
      'no-key-store':
        this.listing?.linux === false ? 'passwords.keyStoreRefused' : 'passwords.noKeyStore',
      unreadable: 'passwords.unreadable',
    };
    return this.t(known[error] ?? 'passwords.error.failed');
  }

  private fail(error: string): void {
    this.say(this.failure(error), true);
  }

  protected override render(): TemplateResult | typeof nothing {
    const listing = this.listing;
    if (listing === undefined) return nothing;
    if (listing.state !== 'ready') {
      return html`<p class="note" role="status">${this.failure(listing.state)}</p>`;
    }
    const writes = !listing.privateWindow;
    const query = this.query.trim();
    return html`
      <p class="note">${this.t('passwords.note')}</p>
      ${listing.privateWindow ? html`<p class="note">${this.t('passwords.private')}</p>` : nothing}
      ${listing.savingAllowed ? nothing : html`<p class="note">${this.t('passwords.managed')}</p>`}
      <div class="tools">
        <input
          type="search"
          aria-label=${this.t('passwords.search')}
          placeholder=${this.t('passwords.search')}
          .value=${this.query}
          @input=${(event: Event) => {
            const input = event.target;
            if (!(input instanceof HTMLInputElement)) return;
            this.query = input.value;
            this.shown = new Map();
            void this.load();
          }}
        />
        <button
          type="button"
          ?disabled=${!writes || !listing.savingAllowed || this.busy}
          @click=${() => void this.importFile()}
        >
          ${this.t('passwords.import')}
        </button>
        <button
          type="button"
          ?disabled=${listing.items.length === 0 || this.busy}
          @click=${() => this.dialog('#export')?.showModal()}
        >
          ${this.t('passwords.export')}
        </button>
      </div>
      <p role=${this.message?.alert === true ? 'alert' : 'status'} class="note">
        ${this.message?.text ?? ''}
      </p>
      ${
        listing.items.length === 0
          ? html`<p class="note">
              ${query === '' ? this.t('passwords.empty') : this.t('passwords.noMatch', { query })}
            </p>`
          : html`<ul aria-label=${this.t('passwords.list')}>
              ${repeat(
                listing.items,
                (item) => item.id,
                (item) => this.renderItem(item, writes),
              )}
            </ul>`
      }
      ${this.renderEdit()} ${this.renderDelete()} ${this.renderExport()}
    `;
  }

  private renderItem(item: Item, writes: boolean): TemplateResult {
    const password = this.shown.get(item.id);
    return html`<li>
      <span class="name">
        <span>${new URL(item.origin).host}</span>
        <span class="note"
          >${item.username === '' ? this.t('passwords.noUser') : item.username}</span
        >
        ${password === undefined ? nothing : html`<span class="secret">${password}</span>`}
      </span>
      <span class="buttons">
        <button
          type="button"
          aria-pressed=${password === undefined ? 'false' : 'true'}
          aria-label=${this.action(password === undefined ? 'passwords.show' : 'passwords.hide', item)}
          @click=${() => void this.toggle(item)}
        >
          ${this.t(password === undefined ? 'passwords.show' : 'passwords.hide')}
        </button>
        <button
          type="button"
          aria-label=${this.action('passwords.copyUser', item)}
          @click=${() => void this.copy(item, 'username')}
        >
          ${this.t('passwords.copyUser')}
        </button>
        <button
          type="button"
          aria-label=${this.action('passwords.copyPassword', item)}
          @click=${() => void this.copy(item, 'password')}
        >
          ${this.t('passwords.copyPassword')}
        </button>
        <button
          type="button"
          ?disabled=${!writes}
          aria-label=${this.action('passwords.edit', item)}
          @click=${() => void this.edit(item)}
        >
          ${this.t('passwords.edit')}
        </button>
        <button
          type="button"
          ?disabled=${!writes}
          aria-label=${this.action('passwords.delete', item)}
          @click=${() => {
            this.pending = item;
            this.dialog('#delete')?.showModal();
          }}
        >
          ${this.t('passwords.delete')}
        </button>
      </span>
    </li>`;
  }

  private renderEdit(): TemplateResult {
    const draft = this.draft;
    const field = (name: keyof Draft, value: string): void => {
      if (this.draft !== undefined) this.draft = { ...this.draft, [name]: value };
      this.editError = undefined;
    };
    return html`<dialog
      id="edit"
      aria-labelledby="edit-title"
      @close=${() => {
        this.draft = undefined;
        this.editError = undefined;
      }}
    >
      <form method="dialog" @submit=${(event: SubmitEvent) => void this.saveDraft(event)}>
        <h3 id="edit-title">${this.t('passwords.editTitle')}</h3>
        <label>
          ${this.t('passwords.site')}
          <input
            name="origin"
            type="text"
            autocomplete="off"
            .value=${draft?.origin ?? ''}
            @input=${(event: Event) => field('origin', fieldText(event))}
          />
        </label>
        <label>
          ${this.t('passwords.user')}
          <input
            name="username"
            type="text"
            autocomplete="off"
            .value=${draft?.username ?? ''}
            @input=${(event: Event) => field('username', fieldText(event))}
          />
        </label>
        <label>
          ${this.t('passwords.password')}
          <input
            name="password"
            type="text"
            autocomplete="off"
            spellcheck="false"
            .value=${draft?.password ?? ''}
            @input=${(event: Event) => field('password', fieldText(event))}
          />
        </label>
        <label>
          ${this.t('passwords.noteLabel')}
          <textarea
            name="note"
            rows="3"
            .value=${draft?.note ?? ''}
            @input=${(event: Event) => field('note', fieldText(event))}
          ></textarea>
        </label>
        <p role="alert" class="error">${this.editError ?? ''}</p>
        <div class="buttons">
          <button type="button" @click=${() => this.dialog('#edit')?.close()}>
            ${this.t('passwords.cancel')}
          </button>
          <button type="submit" class="primary">${this.t('passwords.save')}</button>
        </div>
      </form>
    </dialog>`;
  }

  private renderDelete(): TemplateResult {
    const item = this.pending;
    return html`<dialog id="delete" aria-labelledby="delete-question">
      <p id="delete-question">
        ${item === undefined ? '' : this.t('passwords.deleteQuestion', { entry: this.entryName(item) })}
      </p>
      <div class="buttons">
        <button type="button" @click=${() => this.dialog('#delete')?.close()}>
          ${this.t('passwords.cancel')}
        </button>
        <button type="button" class="primary" @click=${() => void this.deleteEntry()}>
          ${this.t('passwords.delete')}
        </button>
      </div>
    </dialog>`;
  }

  private renderExport(): TemplateResult {
    return html`<dialog id="export" aria-labelledby="export-question">
      <h3 id="export-question">${this.t('passwords.exportQuestion')}</h3>
      <p>${this.t('passwords.exportWarning')}</p>
      <div class="buttons">
        <button type="button" @click=${() => this.dialog('#export')?.close()}>
          ${this.t('passwords.cancel')}
        </button>
        <button type="button" class="primary" @click=${() => void this.exportFile()}>
          ${this.t('passwords.exportConfirm')}
        </button>
      </div>
    </dialog>`;
  }

  private dialog(selector: string): HTMLDialogElement | null {
    return this.renderRoot.querySelector<HTMLDialogElement>(selector);
  }

  private async toggle(item: Item): Promise<void> {
    if (this.shown.has(item.id)) {
      this.shown = new Map([...this.shown].filter(([id]) => id !== item.id));
      return;
    }
    const draft = draftOf(await this.bridge?.invoke('settings.getPassword', { id: item.id }));
    if (draft === undefined) {
      this.fail('missing');
      return;
    }
    this.shown = new Map([...this.shown, [item.id, draft.password]]);
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.shown = new Map([...this.shown].filter(([id]) => id !== item.id));
    }, showMs);
    this.timers.add(timer);
  }

  private async copy(item: Item, field: 'username' | 'password'): Promise<void> {
    const result: unknown = await this.bridge?.invoke('settings.copyPassword', {
      id: item.id,
      field,
    });
    if (isRecord(result) && result['copied'] === true) {
      this.say(this.t(field === 'username' ? 'passwords.copiedUser' : 'passwords.copiedPassword'));
    } else {
      this.fail('failed');
    }
  }

  private async edit(item: Item): Promise<void> {
    const draft = draftOf(await this.bridge?.invoke('settings.getPassword', { id: item.id }));
    if (draft === undefined) {
      this.fail('missing');
      return;
    }
    this.draft = draft;
    this.dialog('#edit')?.showModal();
  }

  private async saveDraft(event: SubmitEvent): Promise<void> {
    // The page cannot submit forms; it asks the browser instead.
    event.preventDefault();
    const draft = this.draft;
    if (draft === undefined) return;
    // The browser takes no longer text, so the page says what fits instead of sending it.
    const names = ['origin', 'username', 'password', 'note'] as const;
    if (names.some((name) => draft[name].length > passwordFieldLimits[name])) {
      const number = new Intl.NumberFormat(this.i18n?.language);
      this.editError = this.t(
        'passwords.error.tooLong',
        Object.fromEntries(names.map((name) => [name, number.format(passwordFieldLimits[name])])),
      );
      return;
    }
    let error: string | undefined;
    try {
      error = failureOf(await this.bridge?.invoke('settings.updatePassword', draft));
    } catch {
      error = 'failed';
    }
    if (error !== undefined) {
      // The dialog stays open and says why, as the rest of the page is out of reach behind it.
      this.editError = this.failure(error);
      return;
    }
    this.dialog('#edit')?.close();
    this.shown = new Map();
    this.say(this.t('passwords.saved'));
    await this.load();
  }

  private async deleteEntry(): Promise<void> {
    const item = this.pending;
    this.dialog('#delete')?.close();
    if (item === undefined) return;
    const error = failureOf(
      await this.bridge?.invoke('settings.removePasswords', { ids: [item.id] }),
    );
    if (error !== undefined) {
      this.fail(error);
      return;
    }
    this.shown = new Map();
    this.say(this.t('passwords.deleted'));
    await this.load();
  }

  private async importFile(): Promise<void> {
    this.busy = true;
    try {
      const result: unknown = await this.bridge?.invoke('settings.importPasswords', {});
      const error = failureOf(result);
      if (error === 'canceled') return;
      if (error !== undefined || !isRecord(result)) {
        this.fail(error ?? 'failed');
        return;
      }
      const number = new Intl.NumberFormat(this.i18n?.language);
      const count = (name: string): string => {
        const value = result[name];
        return number.format(typeof value === 'number' ? value : 0);
      };
      this.say(
        this.t('passwords.imported', {
          added: count('added'),
          updated: count('updated'),
          unchanged: count('unchanged'),
          notWeb: count('notWeb'),
          invalid: count('invalid'),
          repeated: count('repeated'),
        }),
      );
      await this.load();
    } catch {
      this.fail('failed');
    } finally {
      this.busy = false;
    }
  }

  private async exportFile(): Promise<void> {
    this.dialog('#export')?.close();
    this.busy = true;
    try {
      const result: unknown = await this.bridge?.invoke('settings.exportPasswords', {
        confirmed: true,
      });
      const error = failureOf(result);
      if (error === 'canceled') return;
      if (error !== undefined || !isRecord(result)) {
        this.fail(error ?? 'failed');
        return;
      }
      const count = result['count'];
      this.say(
        this.t('passwords.exported', {
          count: new Intl.NumberFormat(this.i18n?.language).format(
            typeof count === 'number' ? count : 0,
          ),
        }),
      );
    } catch {
      // The browser wrote no file, and no part of one.
      this.fail('failed');
    } finally {
      this.busy = false;
    }
  }
}
