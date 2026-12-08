import * as v from 'valibot';
import { layoutPresetIds } from '../layout-presets.ts';
import { windowCommands } from '../shortcuts.ts';
import { defineEvent, defineRequest } from './contract.ts';

const SettingKey = v.pipe(v.string(), v.regex(/^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/));

/**
 * Why the value that the organization set for the policy of a setting does not apply: the
 * policy and the state of its value. The page words the state itself; the technical reason
 * stays in the log of the browser.
 */
export const PolicyIgnored = v.strictObject({
  policy: v.pipe(v.string(), v.regex(/^[A-Z][A-Za-z0-9]*$/), v.maxLength(100)),
  state: v.picklist(['invalid', 'not-allowed-as-recommended', 'sensitive-requires-machine']),
});

/** Why the value that the organization set for the policy of a setting does not apply. */
export type PolicyIgnored = v.InferOutput<typeof PolicyIgnored>;

/**
 * A setting as the settings page shows it: its key, its effective value, whether a
 * mandatory policy sets the value, so it cannot be changed, whether the user set a value
 * other than the default, whether the value is the one that a recommended policy suggests,
 * whether the value differs from the one that the browser started with and takes effect
 * only after a restart, and why the value that the organization set for it does not apply,
 * if it does not.
 */
export const SettingView = v.strictObject({
  key: SettingKey,
  value: v.unknown(),
  locked: v.boolean(),
  changed: v.boolean(),
  recommended: v.boolean(),
  restart: v.boolean(),
  policyIgnored: v.optional(PolicyIgnored),
});

/** A setting as the settings page shows it. */
export type SettingView = v.InferOutput<typeof SettingView>;

/** The accent presets with their colors in light and dark mode, for the swatches. */
const AccentSwatch = v.strictObject({ id: v.string(), light: v.string(), dark: v.string() });

/** Returns every setting that the settings page shows, and the accent swatches. */
export const GetSettings = defineRequest({
  channel: 'settings.getAll',
  request: v.strictObject({}),
  response: v.strictObject({ settings: v.array(SettingView), accents: v.array(AccentSwatch) }),
  capability: 'page:settings',
});

/** Changes a setting; the browser process validates the value against its schema. */
export const SetSetting = defineRequest({
  channel: 'settings.set',
  request: v.strictObject({ key: SettingKey, value: v.unknown() }),
  response: v.union([
    v.strictObject({ ok: v.literal(true) }),
    v.strictObject({ ok: v.literal(false), error: v.picklist(['unknown', 'locked', 'invalid']) }),
  ]),
  capability: 'page:settings',
  ratePerSecond: 20,
});

/**
 * Applies a layout preset: its settings change in one step, with one change and one save, and
 * those that a mandatory policy sets keep their values, which the answer names. The setup guide
 * uses it too.
 */
export const ApplyLayoutPreset = defineRequest({
  channel: 'settings.applyLayoutPreset',
  request: v.strictObject({ preset: v.picklist(layoutPresetIds) }),
  response: v.strictObject({ applied: v.array(SettingKey), locked: v.array(SettingKey) }),
  capability: 'page:settings',
  ratePerSecond: 5,
});

/** Sent to the settings page when settings changed, also in another window or by policy. */
export const SettingsChanged = defineEvent({
  channel: 'settings.changed',
  payload: v.strictObject({ settings: v.array(SettingView) }),
  capability: 'page:settings',
});

/**
 * Sent to a settings page whose address names a row or a section already, such as
 * `app://settings/#tabs.position`, when the browser opens that address again: the page
 * shows the row once more and gives it the focus, which a change of its address would do.
 * The page only looks the id up.
 */
export const SettingsReveal = defineEvent({
  channel: 'settings.reveal',
  payload: v.strictObject({ id: v.pipe(v.string(), v.regex(/^[a-z][a-zA-Z0-9.-]{0,63}$/)) }),
  capability: 'page:settings',
});

/** Sets settings back to their defaults; settings that a policy fixes stay as they are. */
export const ResetSettings = defineRequest({
  channel: 'settings.reset',
  request: v.strictObject({ keys: v.pipe(v.array(SettingKey), v.maxLength(200)) }),
  response: v.null(),
  capability: 'page:settings',
  ratePerSecond: 5,
});

/** Saves the settings that the user changed to a file that the user picks. */
export const ExportSettings = defineRequest({
  channel: 'settings.export',
  request: v.strictObject({}),
  response: v.strictObject({ saved: v.boolean() }),
  capability: 'page:settings',
  ratePerSecond: 2,
});

/** Reads settings from a file that the user picks, and tells what it changed. */
export const ImportSettings = defineRequest({
  channel: 'settings.import',
  request: v.strictObject({}),
  response: v.union([
    v.strictObject({ ok: v.literal(true), applied: v.number(), skipped: v.number() }),
    v.strictObject({ ok: v.literal(false), error: v.picklist(['canceled', 'invalid']) }),
  ]),
  capability: 'page:settings',
  ratePerSecond: 2,
});

/** Quits the browser and starts it again with the open tabs, so changed settings take effect. */
export const RestartBrowser = defineRequest({
  channel: 'settings.restart',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'page:settings',
  ratePerSecond: 1,
});

/**
 * Asks for the folder of downloads in the system's dialog and sets it; the page never names
 * a folder itself.
 */
export const ChooseDownloadFolder = defineRequest({
  channel: 'settings.chooseDownloadFolder',
  request: v.strictObject({}),
  response: v.strictObject({ chosen: v.boolean() }),
  capability: 'page:settings',
  ratePerSecond: 2,
});

/** How far back clearing the browsing data goes: the last hour, day, week or four weeks, or all. */
export const clearRanges = ['hour', 'day', 'week', 'month', 'all'] as const;

/**
 * Why clearing browsing data kept the saved passwords: a private window asked, which never
 * changes them, or the key store of the system does not open them now, which a time range
 * needs.
 */
export const PasswordsKept = v.picklist(['private', 'no-key-store', 'unreadable']);

/** Why clearing browsing data kept the saved passwords. */
export type PasswordsKept = v.InferOutput<typeof PasswordsKept>;

/**
 * Clears browsing data: the history and the saved passwords of a time range, and all cookies
 * and site data, and the cache, of web pages in regular windows. The saved passwords come
 * last, so a key store that does not open them never keeps the other kinds from being cleared;
 * the answer says why they were kept, if they were.
 */
export const ClearBrowsingData = defineRequest({
  channel: 'settings.clearData',
  request: v.strictObject({
    range: v.picklist(clearRanges),
    history: v.boolean(),
    cookies: v.boolean(),
    cache: v.boolean(),
    passwords: v.optional(v.boolean()),
  }),
  response: v.strictObject({ passwordsKept: v.optional(PasswordsKept) }),
  capability: 'page:settings',
  ratePerSecond: 1,
});

/**
 * The keyboard shortcuts of every command, as the window uses them, and those that the system
 * gives a command besides, which people cannot change, such as Command+Q on macOS.
 */
export const GetShortcuts = defineRequest({
  channel: 'settings.getShortcuts',
  request: v.strictObject({}),
  response: v.strictObject({
    mac: v.boolean(),
    commands: v.array(
      v.strictObject({
        command: v.picklist(windowCommands),
        shortcuts: v.array(v.string()),
        system: v.array(v.string()),
        changed: v.boolean(),
      }),
    ),
  }),
  capability: 'page:settings',
  ratePerSecond: 10,
});

/**
 * Starts waiting for the next key press of the settings page. It answers once the browser
 * waits, and `settings.shortcutRecorded` tells the key press.
 */
export const RecordShortcut = defineRequest({
  channel: 'settings.recordShortcut',
  request: v.strictObject({}),
  response: v.null(),
  capability: 'page:settings',
  ratePerSecond: 10,
});

/**
 * The key press that the settings page waited for, as a shortcut, with the reason why it
 * cannot be one; no shortcut when the wait ended without one, such as with Escape.
 */
export const ShortcutRecorded = defineEvent({
  channel: 'settings.shortcutRecorded',
  payload: v.strictObject({
    shortcut: v.nullable(v.string()),
    problem: v.nullable(v.picklist(['text', 'altgr', 'system'])),
  }),
  capability: 'page:settings',
});

/**
 * Sent to the settings page when the shortcuts of the windows changed without a change of a
 * setting, as when a policy turns private windows or the developer tools off; the page reads
 * them again.
 */
export const ShortcutsChanged = defineEvent({
  channel: 'settings.shortcutsChanged',
  payload: v.strictObject({}),
  capability: 'page:settings',
});

/** Saves the colors of the custom theme in a file that the user picks. */
export const ExportTheme = defineRequest({
  channel: 'settings.exportTheme',
  request: v.strictObject({}),
  response: v.strictObject({ saved: v.boolean() }),
  capability: 'page:settings',
  ratePerSecond: 2,
});

/** Reads the colors of a theme from a file that the user picks and uses them. */
export const ImportTheme = defineRequest({
  channel: 'settings.importTheme',
  request: v.strictObject({}),
  response: v.strictObject({
    ok: v.boolean(),
    error: v.optional(v.picklist(['canceled', 'invalid'])),
  }),
  capability: 'page:settings',
  ratePerSecond: 2,
});

/**
 * Asks for an image in the system's dialog and makes it the background of the new tab page;
 * the page never names a file itself.
 */
export const ChooseNewTabImage = defineRequest({
  channel: 'settings.chooseNewTabImage',
  request: v.strictObject({}),
  response: v.strictObject({ chosen: v.boolean(), error: v.optional(v.literal('invalid')) }),
  capability: 'page:settings',
  ratePerSecond: 2,
});
