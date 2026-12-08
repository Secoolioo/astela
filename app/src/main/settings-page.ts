import {
  CustomThemeSetting,
  DownloadFolderSetting,
  NewTabBackgroundSetting,
  ThemeSetting,
} from './core-settings.ts';
import { app, webContents, type Session, type WebContents } from 'electron';
import { relaunch } from './relaunch.ts';
import { accentColors, accentPresets } from '../domain/appearance/accent.ts';
import { restartArguments } from '../domain/navigation/restart.ts';
import type { SettingDefinition } from '../domain/settings/setting.ts';
import { settingUi } from './setting-ui.ts';
import type { SettingInspection, SettingsService } from '../domain/settings/settings-service.ts';
import type { PolicyService, PolicyStatus } from '../domain/policy/policy-service.ts';
import { toDisposable, type Disposable } from '../shared/disposable.ts';
import { layoutKeys, layoutPresets } from '../shared/layout-presets.ts';
import {
  ApplyLayoutPreset,
  ChooseDownloadFolder,
  ClearBrowsingData,
  GetShortcuts,
  RecordShortcut,
  ChooseNewTabImage,
  ExportTheme,
  ImportTheme,
  ShortcutRecorded,
  ExportSettings,
  GetSettings,
  ImportSettings,
  ResetSettings,
  RestartBrowser,
  SetSetting,
  SettingsChanged,
  ShortcutsChanged,
  type PolicyIgnored,
  type SettingView,
} from '../shared/ipc/settings-contracts.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import { shortcutsOf, systemShortcutsOf } from '../shared/menu-shortcuts.ts';
import {
  shortcutProblem,
  windowCommands,
  type ShortcutOverrides,
  type WindowCommand,
} from '../shared/shortcuts.ts';
import type { IpcRouter } from '../platform/electron/ipc-router.ts';
import { expandFolder } from './download-folder.ts';

/** The policies that turn commands off, and with them their shortcuts. */
const shortcutPolicies: ReadonlySet<string> = new Set([
  'PrivateModeAvailability',
  'DeveloperToolsAvailability',
]);

/**
 * Whether a request comes from the settings page itself. The setup guide may use the settings
 * too, but only the settings page resets, exports and imports them.
 * @param sender - The page that sent the request.
 */
function fromSettingsPage(sender: WebContents): boolean {
  try {
    return new URL(sender.getURL()).host === 'settings';
  } catch {
    return false;
  }
}

/**
 * Why the value that the organization set for a policy does not apply: the state of its
 * first value in the order of precedence, unless a value of the policy applies before it.
 * The page words the state in the language of the browser; the reason in English, such as
 * the check that the value failed, is in the log.
 * @param statuses - Every policy value of the last read, in the order of precedence.
 * @param policy - The name of the policy, if the setting has one.
 */
export function ignoredPolicyOf(
  statuses: readonly PolicyStatus[],
  policy: string | undefined,
): PolicyIgnored | undefined {
  const first = statuses.find(({ name, state }) => name === policy && state !== 'overridden');
  if (first === undefined) return undefined;
  const { name, state } = first;
  // A value that applies needs no note, and the policy of a setting is never unknown.
  return state === 'applied' || state === 'overridden' || state === 'unknown'
    ? undefined
    : { policy: name, state };
}

/**
 * What the settings page shows of a setting. A value of the user counts as changed when it
 * differs from the default, or when the organization recommends a value, which Reset brings
 * back, also when the user's value is the default.
 * @param definition - The setting.
 * @param inspection - Its value and where the value comes from.
 * @param startValues - Values of the settings that need a restart, as JSON, at this start.
 * @param policyIgnored - Why the organization's value of the setting does not apply, if it
 *   does not.
 */
export function settingView(
  definition: SettingDefinition<unknown>,
  inspection: SettingInspection<unknown>,
  startValues: ReadonlyMap<string, string>,
  policyIgnored?: PolicyIgnored,
): SettingView {
  const { value, locked } = inspection;
  return {
    key: definition.key,
    value,
    locked,
    changed:
      !locked &&
      inspection.userValue !== undefined &&
      (inspection.recommendedValue !== undefined ||
        JSON.stringify(inspection.userValue) !== JSON.stringify(definition.default)),
    recommended: inspection.source === 'policy-recommended',
    restart:
      definition.restartRequired === true &&
      startValues.get(definition.key) !== JSON.stringify(value),
    ...(policyIgnored === undefined ? {} : { policyIgnored }),
  };
}

/**
 * Connects the settings page to the settings: it reads and writes every setting that has a
 * place on the page, and hears about every change, wherever it came from.
 * @param router - IPC router.
 * @param settings - Loaded settings.
 * @param policies - The policy values of the last read, for the values that do not apply, and
 *   their changes, which can change the shortcuts that the page shows.
 * @param definitions - All settings; those with a row in `settingUi` (`setting-ui.ts`) appear on
 *   the page.
 * @param internal - Session of the browser's own views, whose pages receive changes.
 * @param startValues - The values, as JSON, that the settings which need a restart had when
 *   the browser started.
 * @param browsingData - The data service and the session of web pages, whose data the page
 *   clears, and what forgets the back and forward history of the tabs and of the session files
 *   when the whole history goes.
 * @param shortcuts - The shortcuts of the windows, and a way to wait for a key press of a page.
 * @param newTabFolder - The folder in the profile of the background image of the new tab page.
 * @returns A disposable that stops publishing changes.
 */
export function connectSettingsPage(
  router: IpcRouter,
  settings: SettingsService,
  policies: Pick<PolicyService, 'statuses' | 'onDidChange'>,
  definitions: readonly SettingDefinition<unknown>[],
  internal: Session,
  startValues: ReadonlyMap<string, string>,
  browsingData: {
    readonly data: Pick<DataClient, 'call'>;
    readonly web: () => readonly Session[];
    readonly forgetTabHistories: () => Promise<void>;
  },
  shortcuts: {
    readonly table: () => ReadonlyMap<string, WindowCommand>;
    readonly overrides: () => ShortcutOverrides;
    readonly record: (contents: WebContents) => Promise<string | undefined>;
  },
  newTabFolder: string,
): Disposable {
  const shown = new Map(
    definitions.filter((definition) => settingUi.has(definition.key)).map((d) => [d.key, d]),
  );
  const view = (definition: SettingDefinition<unknown>): SettingView => {
    const shownView = settingView(
      definition,
      settings.inspect(definition),
      startValues,
      ignoredPolicyOf(policies.statuses(), definition.policy?.name),
    );
    // The folder of downloads shows as downloads use it, with Chrome's variables replaced.
    if (definition.key === 'downloads.folder' && typeof shownView.value === 'string') {
      return { ...shownView, value: expandFolder(shownView.value) };
    }
    // A folder that a mandatory policy sets holds every download, so nothing asks where.
    if (definition.key === 'downloads.ask' && settings.inspect(DownloadFolderSetting).locked) {
      return { ...shownView, value: false, locked: true, changed: false, recommended: false };
    }
    return shownView;
  };
  router.handle(GetSettings, () => ({
    settings: [...shown.values()].map(view),
    accents: accentPresets.map((id) => {
      const { light, dark } = accentColors(id);
      return { id, light, dark };
    }),
  }));
  router.handle(SetSetting, ({ key, value }) => {
    const definition = shown.get(key);
    if (definition === undefined) {
      return { ok: false, error: 'unknown' } as const;
    }
    // Only the system's dialog sets a folder.
    if (settingUi.get(key)?.control === 'folder') return { ok: false, error: 'invalid' } as const;
    const result = settings.set(definition, value);
    if (result.ok) {
      return { ok: true } as const;
    }
    return {
      ok: false,
      error: result.error.kind === 'locked-by-policy' ? 'locked' : 'invalid',
    } as const;
  });
  // A layout preset sets its settings at once, apart from those that a policy sets; the setup
  // guide applies presets too.
  router.handle(ApplyLayoutPreset, ({ preset }) => {
    const values = layoutPresets[preset];
    const entries = layoutKeys.flatMap((key) => {
      const definition = shown.get(key);
      return definition === undefined ? [] : [[definition, values[key]] as const];
    });
    const written = settings.setMany(entries);
    if (!written.ok) throw new Error(`The layout preset ${preset} is invalid`);
    return { applied: [...written.value.applied], locked: [...written.value.locked] };
  });
  router.handle(ResetSettings, ({ keys }, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page resets settings');
    for (const key of keys) {
      const definition = shown.get(key);
      if (definition !== undefined && !settings.inspect(definition).locked) {
        settings.reset(definition);
      }
    }
    return null;
  });
  router.handle(ExportSettings, async (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page exports settings');
    const { exportSettings } = await import('./settings-file.ts');
    return { saved: await exportSettings(sender, [...shown.values()], settings) };
  });
  router.handle(ImportSettings, async (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page imports settings');
    const { importSettings } = await import('./settings-file.ts');
    return importSettings(sender, shown, settings, newTabFolder);
  });
  router.handle(ChooseDownloadFolder, async (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page chooses folders');
    const definition = shown.get('downloads.folder');
    if (definition === undefined || settings.inspect(definition).locked) return { chosen: false };
    const current = settings.get(definition);
    const { chooseFolder } = await import('./settings-file.ts');
    const folder = await chooseFolder(
      sender,
      typeof current === 'string' && current !== ''
        ? expandFolder(current)
        : app.getPath('downloads'),
    );
    return { chosen: folder !== undefined && settings.set(definition, folder).ok };
  });
  router.handle(GetShortcuts, (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page reads the shortcuts');
    const table = shortcuts.table();
    const overrides = shortcuts.overrides();
    return {
      mac: process.platform === 'darwin',
      commands: windowCommands.map((command) => ({
        command,
        shortcuts: shortcutsOf(table, command),
        system: [...systemShortcutsOf(process.platform, command)],
        changed: overrides[command] !== undefined,
      })),
    };
  });
  router.handle(RecordShortcut, (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page records shortcuts');
    // The answer tells the page that the browser waits; the key press follows as an event.
    void shortcuts.record(sender).then((shortcut) => {
      if (sender.isDestroyed()) return;
      router.publish(ShortcutRecorded, sender, {
        shortcut: shortcut ?? null,
        problem:
          shortcut === undefined ? null : (shortcutProblem(shortcut, process.platform) ?? null),
      });
    });
    return null;
  });
  router.handle(ExportTheme, async (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page exports themes');
    const { exportTheme } = await import('./settings-file.ts');
    const theme = settings.get(CustomThemeSetting);
    return { saved: await exportTheme(sender, theme) };
  });
  router.handle(ImportTheme, async (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page imports themes');
    const { importTheme } = await import('./settings-file.ts');
    const result = await importTheme(sender);
    if (!result.ok) return { ok: false, error: result.error };
    const saved =
      settings.set(CustomThemeSetting, result.theme).ok && settings.set(ThemeSetting, 'custom').ok;
    return saved ? { ok: true } : { ok: false, error: 'invalid' as const };
  });
  router.handle(ChooseNewTabImage, async (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page chooses images');
    const { chooseNewTabImage } = await import('./settings-file.ts');
    const image = await chooseNewTabImage(sender, newTabFolder);
    if (image === 'invalid') return { chosen: false, error: 'invalid' as const };
    if (image === undefined) return { chosen: false };
    return {
      chosen: settings.set(NewTabBackgroundSetting, { kind: 'image', file: image.file }).ok,
    };
  });
  router.handle(ClearBrowsingData, async (request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page clears data');
    const { clearBrowsingData } = await import('./clear-data.ts');
    await clearBrowsingData(request, browsingData.data, browsingData.web(), Date.now());
    // Entries carry no time, so only clearing all of the history clears the tabs' histories.
    if (request.history && request.range === 'all') await browsingData.forgetTabHistories();
    return null;
  });
  router.handle(RestartBrowser, (_request, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page restarts the browser');
    relaunch(restartArguments(process.argv.slice(1), process.defaultApp));
    // Quitting saves the session and the settings first, as on every quit.
    app.quit();
    return null;
  });
  const toPages = (send: (contents: WebContents) => void): void => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.session === internal) send(contents);
    }
  };
  const settingsListener = settings.onDidChange(({ keys }) => {
    // The folder's policy decides whether the question of each download can be on.
    const affected = keys.includes('downloads.folder') ? [...keys, 'downloads.ask'] : keys;
    const changed = [...new Set(affected)].flatMap((key) => {
      const definition = shown.get(key);
      return definition === undefined ? [] : [view(definition)];
    });
    if (changed.length === 0) {
      return;
    }
    toPages((contents) => router.publish(SettingsChanged, contents, { settings: changed }));
  });
  // A refresh of the policies can turn private windows or the developer tools off, or on
  // again, which changes their shortcuts without a change of a setting.
  const policyListener = policies.onDidChange((names) => {
    if (!names.some((name) => shortcutPolicies.has(name))) return;
    toPages((contents) => router.publish(ShortcutsChanged, contents, {}));
  });
  return toDisposable(() => {
    settingsListener.dispose();
    policyListener.dispose();
  });
}
