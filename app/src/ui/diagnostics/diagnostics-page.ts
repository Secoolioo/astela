import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import type { MessageKey, Translator } from '../i18n/i18n.ts';
import type { PageBridge } from '../ui-kit/settings-client.ts';

/** How often the page asks the updater's state again, in milliseconds. */
const updatesInterval = 3000;

/** Everything the page shows, as the browser process reports it. */
interface Snapshot {
  readonly version: Readonly<Record<string, string>>;
  readonly folders: readonly { readonly kind: string; readonly path: string }[];
  readonly policies: Policies;
  readonly updates: Updates;
}

interface Policies {
  readonly rows: readonly Row[];
  readonly problems: readonly { readonly source: string; readonly message: string }[];
}

interface Row {
  readonly name: string;
  readonly value?: string;
  readonly hidden: boolean;
  readonly source: string;
  readonly level: string;
  readonly scope: string;
  readonly state: string;
  readonly message?: string;
}

interface Updates {
  readonly state: string;
  readonly reason?: string;
  readonly version?: string;
  readonly percent?: number;
  readonly message?: string;
  readonly lastCheckAt?: number;
  readonly channel: string;
  readonly feed?: string;
  readonly customFeed: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isPolicies = (value: unknown): value is Policies =>
  isRecord(value) && Array.isArray(value['rows']) && Array.isArray(value['problems']);

const isUpdates = (value: unknown): value is Updates =>
  isRecord(value) && typeof value['state'] === 'string' && typeof value['channel'] === 'string';

const isSnapshot = (value: unknown): value is Snapshot =>
  isRecord(value) &&
  isRecord(value['version']) &&
  Array.isArray(value['folders']) &&
  isPolicies(value['policies']) &&
  isUpdates(value['updates']);

/** The versions that the page lists, in order, with the text of their labels. */
const versionRows: readonly (readonly [string, MessageKey])[] = [
  ['app', 'diagnostics.version.app'],
  ['electron', 'diagnostics.version.electron'],
  ['chromium', 'diagnostics.version.chromium'],
  ['node', 'diagnostics.version.node'],
  ['v8', 'diagnostics.version.v8'],
  ['channel', 'diagnostics.version.channel'],
  ['installType', 'diagnostics.version.install'],
];

const folderLabels: Readonly<Record<string, MessageKey>> = {
  profile: 'diagnostics.folder.profile',
  logs: 'diagnostics.folder.logs',
  policy: 'diagnostics.folder.policy',
};

const stateLabels: Readonly<Record<string, MessageKey>> = {
  applied: 'diagnostics.state.applied',
  overridden: 'diagnostics.state.overridden',
  invalid: 'diagnostics.state.invalid',
  unknown: 'diagnostics.state.unknown',
  'not-allowed-as-recommended': 'diagnostics.state.notRecommended',
  'sensitive-requires-machine': 'diagnostics.state.sensitive',
};

/**
 * The diagnostics page: the versions and folders of the browser, every policy that is set
 * with its source and state, the state of the updater, and a button that copies a redacted
 * report as text. It reads from the browser process and sends nothing anywhere.
 */
export class DiagnosticsPage extends LitElement {
  static override properties = {
    snapshot: { state: true },
    notice: { state: true },
  };

  /** Styles of the page, scoped to its shadow root. */
  static override styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      max-width: 960px;
      margin: 0 auto;
      padding: var(--space-3) var(--space-3) var(--space-7);
    }
    header {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      margin: var(--space-5) 0 var(--space-2);
    }
    h1 {
      flex: 1;
      margin: 0;
      font-size: var(--font-size-title);
      line-height: var(--line-height-title);
      font-weight: 600;
    }
    h2 {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      margin: var(--space-5) 0 var(--space-2);
      font-size: var(--font-size-large);
      line-height: var(--line-height-ui);
      font-weight: 600;
    }
    h2 span {
      flex: 1;
    }
    p {
      margin: 0 0 var(--space-2);
      color: var(--text-2);
    }
    section {
      padding: var(--space-1) var(--space-3);
      border: 1px solid var(--line-1);
      border-radius: var(--radius-2);
      background: var(--surface-1);
      overflow-x: auto;
    }
    dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: var(--space-1) var(--space-4);
      margin: var(--space-2) 0;
    }
    dt {
      color: var(--text-2);
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      padding: var(--space-2) var(--space-2) var(--space-2) 0;
      border-top: 1px solid var(--line-1);
      text-align: start;
      vertical-align: top;
      overflow-wrap: anywhere;
    }
    thead th {
      border-top: 0;
      color: var(--text-2);
      font-size: var(--font-size-small);
      font-weight: 600;
    }
    tbody th {
      font-weight: 600;
    }
    .value,
    .path {
      font-family: ui-monospace, monospace;
      font-size: var(--font-size-small);
    }
    .muted {
      color: var(--text-2);
    }
    .ignored {
      font-weight: 600;
    }
    .empty {
      margin: var(--space-2) 0;
      color: var(--text-2);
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
    button:hover {
      background: var(--surface-hover);
    }
    .status {
      min-height: 1.5em;
      color: var(--text-2);
    }
    :focus-visible {
      outline: 2px solid var(--focus-ring);
      outline-offset: 1px;
    }
  `;

  declare snapshot: Snapshot | undefined;
  /** What the last button did, which the status line tells. */
  declare notice: 'copied' | 'reloaded' | undefined;
  bridge: PageBridge | undefined;
  i18n: Translator | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    super();
    this.notice = undefined;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.read().then(() => {
      document.documentElement.dataset['ready'] = 'true';
    });
    // The updater starts after the first window, and its state changes while the page is open.
    this.timer = setInterval(() => void this.readUpdates(), updatesInterval);
  }

  override disconnectedCallback(): void {
    clearInterval(this.timer);
    super.disconnectedCallback();
  }

  private t(key: MessageKey, values?: Record<string, string>): string {
    return this.i18n?.t(key, values) ?? key;
  }

  protected override render(): TemplateResult {
    const { snapshot } = this;
    return html`
      <header>
        <h1>${this.t('diagnostics.title')}</h1>
        <button @click=${this.copy}>${this.t('diagnostics.copy')}</button>
      </header>
      <p>${this.t('diagnostics.intro')}</p>
      <p class="status" role="status">
        ${this.notice === undefined ? '' : this.t(this.notice === 'copied' ? 'diagnostics.copied' : 'diagnostics.reloaded')}
      </p>
      ${
        snapshot === undefined
          ? nothing
          : html`${this.renderVersion(snapshot)} ${this.renderPolicies(snapshot.policies)}
            ${this.renderUpdates(snapshot.updates)}`
      }
    `;
  }

  private renderVersion({ version, folders }: Snapshot): TemplateResult {
    return html`<h2>${this.t('diagnostics.version')}</h2>
      <section aria-label=${this.t('diagnostics.version')}>
        <dl>
          ${versionRows.map(
            ([key, label]) =>
              html`<dt>${this.t(label)}</dt>
                <dd>${version[key] ?? ''}</dd>`,
          )}
          <dt>${this.t('diagnostics.version.os')}</dt>
          <dd>
            ${version['platform'] ?? ''} ${version['osVersion'] ?? ''} (${version['arch'] ?? ''})
          </dd>
          ${folders.map(
            ({ kind, path }) =>
              html`<dt>${this.t(folderLabels[kind] ?? 'diagnostics.folder.policy')}</dt>
                <dd class="path">${path}</dd>`,
          )}
        </dl>
      </section>`;
  }

  private renderPolicies({ rows, problems }: Policies): TemplateResult {
    return html`<h2>
        <span>${this.t('diagnostics.policies')}</span>
        <button @click=${this.reload}>${this.t('diagnostics.reload')}</button>
      </h2>
      <section aria-label=${this.t('diagnostics.policies')}>
        ${
          rows.length === 0
            ? html`<p class="empty">${this.t('diagnostics.policies.empty')}</p>`
            : html`<table>
                <thead>
                  <tr>
                    <th scope="col">${this.t('diagnostics.policies.name')}</th>
                    <th scope="col">${this.t('diagnostics.policies.value')}</th>
                    <th scope="col">${this.t('diagnostics.policies.source')}</th>
                    <th scope="col">${this.t('diagnostics.policies.level')}</th>
                    <th scope="col">${this.t('diagnostics.policies.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows.map((row) => this.renderRow(row))}
                </tbody>
              </table>`
        }
      </section>
      ${
        problems.length === 0
          ? nothing
          : html`<h2>${this.t('diagnostics.problems')}</h2>
              <section aria-label=${this.t('diagnostics.problems')}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">${this.t('diagnostics.policies.source')}</th>
                      <th scope="col">${this.t('diagnostics.problems.message')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${problems.map(
                      ({ source, message }) =>
                        html`<tr>
                          <th scope="row" class="path">${source}</th>
                          <td>${message}</td>
                        </tr>`,
                    )}
                  </tbody>
                </table>
              </section>`
      }`;
  }

  private renderRow(row: Row): TemplateResult {
    const applied = row.state === 'applied';
    const status = this.t(stateLabels[row.state] ?? 'diagnostics.state.invalid');
    return html`<tr>
      <th scope="row">${row.name}</th>
      <td class="value">
        ${
          row.hidden
            ? html`<span class="muted">${this.t('diagnostics.policies.hidden')}</span>`
            : (row.value ?? '')
        }
      </td>
      <td>
        <span class="path">${row.source}</span>
        <span class="muted"
          >(${this.t(row.scope === 'machine' ? 'diagnostics.scope.machine' : 'diagnostics.scope.user')})</span
        >
      </td>
      <td>
        ${this.t(row.level === 'mandatory' ? 'diagnostics.level.mandatory' : 'diagnostics.level.recommended')}
      </td>
      <td class=${applied ? '' : 'ignored'}>
        ${status}${
          row.state === 'invalid' && row.message !== undefined
            ? html`<span class="muted"> (${row.message})</span>`
            : nothing
        }
      </td>
    </tr>`;
  }

  private renderUpdates(updates: Updates): TemplateResult {
    const { lastCheckAt } = updates;
    return html`<h2>${this.t('diagnostics.updates')}</h2>
      <section aria-label=${this.t('diagnostics.updates')}>
        <dl>
          <dt>${this.t('diagnostics.updates.state')}</dt>
          <dd>${this.updateState(updates)}</dd>
          <dt>${this.t('diagnostics.updates.feed')}</dt>
          <dd class=${updates.customFeed ? '' : 'path'}>
            ${updates.customFeed ? this.t('diagnostics.updates.customFeed') : (updates.feed ?? '')}
          </dd>
          ${
            // A check that runs or found an update has no time in the state of the updater.
            lastCheckAt === undefined
              ? nothing
              : html`<dt>${this.t('diagnostics.updates.lastCheck')}</dt>
                  <dd>
                    ${new Intl.DateTimeFormat(this.i18n?.language, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(lastCheckAt)}
                  </dd>`
          }
        </dl>
      </section>`;
  }

  private updateState(updates: Updates): string {
    const version = updates.version ?? '';
    switch (updates.state) {
      case 'disabled':
        return this.t(
          updates.reason === 'policy'
            ? 'diagnostics.updates.off'
            : updates.reason === 'no-keys'
              ? 'diagnostics.updates.noKeys'
              : 'diagnostics.updates.installType',
        );
      case 'checking':
        return this.t('diagnostics.updates.checking');
      case 'idle':
        // Before its first check, the updater is idle too, but without the time of a check.
        return this.t(
          updates.lastCheckAt === undefined
            ? 'diagnostics.updates.never'
            : 'diagnostics.updates.idle',
        );
      case 'downloading':
        return this.t('diagnostics.updates.downloading', {
          version,
          percent: String(Math.round(updates.percent ?? 0)),
        });
      case 'ready':
        return this.t('diagnostics.updates.ready', { version });
      case 'failed':
        return this.t('diagnostics.updates.failed', { message: updates.message ?? '' });
      default:
        return this.t('diagnostics.updates.starting');
    }
  }

  private async read(): Promise<void> {
    const result = await this.bridge?.invoke('diagnostics.read', {});
    if (isSnapshot(result)) this.snapshot = result;
  }

  private async readUpdates(): Promise<void> {
    if (document.hidden || this.snapshot === undefined) return;
    const result = await this.bridge?.invoke('diagnostics.updates', {});
    if (isUpdates(result)) this.snapshot = { ...this.snapshot, updates: result };
  }

  private readonly reload = async (): Promise<void> => {
    const result = await this.bridge?.invoke('diagnostics.reloadPolicies', {});
    if (isPolicies(result) && this.snapshot !== undefined) {
      this.snapshot = { ...this.snapshot, policies: result };
      this.notice = 'reloaded';
    }
  };

  private readonly copy = async (): Promise<void> => {
    await this.bridge?.invoke('diagnostics.copy', {});
    this.notice = 'copied';
  };
}
