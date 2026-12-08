import * as v from 'valibot';
import { passwordFieldLimits } from '../password-limits.ts';
import { defineRequest } from './contract.ts';

const Id = v.pipe(v.string(), v.minLength(1), v.maxLength(100));
const Time = v.pipe(v.number(), v.integer(), v.minValue(0));
const Count = v.pipe(v.number(), v.integer(), v.minValue(0));

/** Why a call of the passwords section did not do its work. */
export const PasswordFailure = v.picklist([
  // The fields do not fit: no password, an address that is not a web address, or too long.
  'invalid',
  // Another entry has the same site and user name.
  'duplicate',
  'missing',
  // Private windows never write to the vault.
  'private',
  // An organization forbids new passwords.
  'policy',
  // The system has no key store, or it does not open the data key now.
  'no-key-store',
  'unreadable',
  // A file that is not a file of passwords.
  'file',
  // A file with more passwords or more bytes than one import takes.
  'tooLarge',
  'canceled',
]);

/** Why a call of the passwords section did not do its work. */
export type PasswordFailure = v.InferOutput<typeof PasswordFailure>;

/** A saved password as the list shows it: never with the password itself. */
export const PasswordItem = v.strictObject({
  id: Id,
  origin: v.string(),
  username: v.string(),
  changed: Time,
});

/** A saved password as the list shows it. */
export type PasswordItem = v.InferOutput<typeof PasswordItem>;

/**
 * Lists the saved passwords that match the search words, by site, and says whether passwords
 * can be saved here at all.
 */
export const ListPasswords = defineRequest({
  channel: 'settings.listPasswords',
  request: v.strictObject({ query: v.pipe(v.string(), v.maxLength(256)) }),
  response: v.strictObject({
    // `no-key-store`: the system has none; `unreadable`: it does not open the saved ones now.
    state: v.picklist(['ready', 'no-key-store', 'unreadable']),
    // Whether the page is in a private window, which writes nothing.
    privateWindow: v.boolean(),
    // Whether an organization allows new passwords.
    savingAllowed: v.boolean(),
    // Whether the system is Linux, where the key store is the keyring of the desktop.
    linux: v.boolean(),
    items: v.array(PasswordItem),
  }),
  capability: 'page:settings',
});

const Fields = {
  origin: v.pipe(v.string(), v.maxLength(passwordFieldLimits.origin)),
  username: v.pipe(v.string(), v.maxLength(passwordFieldLimits.username)),
  password: v.pipe(v.string(), v.maxLength(passwordFieldLimits.password)),
  note: v.pipe(v.string(), v.maxLength(passwordFieldLimits.note)),
};

/** Opens one saved password, with the password itself, to show or to edit it. */
export const GetPassword = defineRequest({
  channel: 'settings.getPassword',
  request: v.strictObject({ id: Id }),
  response: v.union([
    v.strictObject({
      ok: v.literal(true),
      entry: v.strictObject({
        id: Id,
        ...Fields,
        created: Time,
        changed: Time,
        lastUsed: Time,
      }),
    }),
    v.strictObject({ ok: v.literal(false), error: PasswordFailure }),
  ]),
  capability: 'page:settings',
  ratePerSecond: 20,
});

/** Changes a saved password. */
export const UpdatePassword = defineRequest({
  channel: 'settings.updatePassword',
  request: v.strictObject({ id: Id, ...Fields }),
  response: v.union([
    v.strictObject({ ok: v.literal(true) }),
    v.strictObject({ ok: v.literal(false), error: PasswordFailure }),
  ]),
  capability: 'page:settings',
  ratePerSecond: 10,
});

/** Deletes saved passwords. */
export const RemovePasswords = defineRequest({
  channel: 'settings.removePasswords',
  request: v.strictObject({ ids: v.pipe(v.array(Id), v.maxLength(1000)) }),
  response: v.union([
    v.strictObject({ ok: v.literal(true) }),
    v.strictObject({ ok: v.literal(false), error: PasswordFailure }),
  ]),
  capability: 'page:settings',
  ratePerSecond: 10,
});

/**
 * Copies the user name or the password of a saved password to the clipboard without the page
 * ever holding it. A copied password leaves the clipboard after a minute, or when the browser
 * quits before, unless something else was copied since.
 */
export const CopyPassword = defineRequest({
  channel: 'settings.copyPassword',
  request: v.strictObject({ id: Id, field: v.picklist(['username', 'password']) }),
  response: v.strictObject({ copied: v.boolean() }),
  capability: 'page:settings',
  ratePerSecond: 10,
});

/** Imports the passwords of a file of another browser, which the user picks. */
export const ImportPasswords = defineRequest({
  channel: 'settings.importPasswords',
  request: v.strictObject({}),
  response: v.union([
    v.strictObject({
      ok: v.literal(true),
      added: Count,
      updated: Count,
      unchanged: Count,
      // Lines with an address that is not a web address, such as Android apps.
      notWeb: Count,
      // Lines without a usable address or password.
      invalid: Count,
      // Lines whose site and user name come again later in the file, which counts the last.
      repeated: Count,
    }),
    v.strictObject({ ok: v.literal(false), error: PasswordFailure }),
  ]),
  capability: 'page:settings',
  ratePerSecond: 2,
});

/**
 * Exports every saved password as a CSV file in Chrome's format, which the user picks. The
 * file is not encrypted, so the page asks first and says so; the call carries the answer.
 */
export const ExportPasswords = defineRequest({
  channel: 'settings.exportPasswords',
  request: v.strictObject({ confirmed: v.literal(true) }),
  response: v.union([
    v.strictObject({ ok: v.literal(true), count: Count }),
    v.strictObject({ ok: v.literal(false), error: PasswordFailure }),
  ]),
  capability: 'page:settings',
  ratePerSecond: 2,
});
