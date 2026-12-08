import { passwordFieldLimits } from '../../shared/password-limits.ts';
import { CsvError, formatCsv, parseCsv } from './csv.ts';

/** A saved password with everything that the vault keeps of it. Times are in milliseconds since 1970. */
export interface PasswordEntry {
  readonly id: string;
  /** The origin of the site, such as `https://example.com`: the scheme, the host and a port that is not the default. */
  readonly origin: string;
  readonly username: string;
  readonly password: string;
  readonly note: string;
  readonly created: number;
  /**
   * When the entry came into this browser or its password or note changed last; an import
   * counts as such a change, whatever time the file gives, so clearing a time range removes
   * what was imported in it.
   */
  readonly changed: number;
  /** When the password was last filled in or copied; 0 when never. */
  readonly lastUsed: number;
}

/** What people type or import for an entry. */
export type PasswordFields = Pick<PasswordEntry, 'origin' | 'username' | 'password' | 'note'>;

/**
 * A password from a file of another browser, with the times of its creation and last use that
 * the file gives.
 */
export interface Login extends PasswordFields {
  readonly created?: number;
  readonly lastUsed?: number;
}

/** The most entries that one file brings in. */
export const maxImportedLogins = 20_000;

/**
 * The origin of an address, when it is a web address.
 * @param address - An address, with its path if it has one.
 * @returns The origin, or `undefined` for anything but `http` and `https`.
 */
export function originOf(address: string): string | undefined {
  try {
    const url = new URL(address.trim());
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== ''
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the fields fit what the vault keeps: a password, and no text beyond the limits.
 * @param fields - The fields of an entry.
 */
export function fieldsFit(fields: PasswordFields): boolean {
  return (
    fields.password !== '' &&
    fields.origin.length <= passwordFieldLimits.origin &&
    fields.username.length <= passwordFieldLimits.username &&
    fields.password.length <= passwordFieldLimits.password &&
    fields.note.length <= passwordFieldLimits.note
  );
}

/** What reading a file of passwords found. */
export type ReadLogins =
  | {
      readonly ok: true;
      readonly logins: readonly Login[];
      /** Lines whose address is not an `http` or `https` address, such as Android apps. */
      readonly notWeb: number;
      /** Lines without a usable address or password, or with text too long. */
      readonly invalid: number;
    }
  | { readonly ok: false; readonly error: 'csv' | 'columns' | 'tooMany' };

/** A time of a Firefox file, in milliseconds since 1970; `undefined` when it is none. */
function timeOf(text: string | undefined): number | undefined {
  const time = Number(text);
  return text !== undefined && text !== '' && Number.isSafeInteger(time) && time > 0
    ? time
    : undefined;
}

/**
 * Reads a file of passwords that a browser exports: the columns `name,url,username,password,note`
 * of Chrome, Edge, Brave, Vivaldi and Opera, `url,username,password,httpRealm,formActionOrigin,
 * guid,timeCreated,timeLastUsed,timePasswordChanged` of Firefox, and `Title,URL,Username,
 * Password,Notes,OTPAuth` of Safari. The columns are found by their names, so the order and
 * extra columns do not matter. Only the origin of an address is kept.
 * @param text - The content of the file.
 */
export function readLoginsCsv(text: string): ReadLogins {
  let records: string[][];
  try {
    records = parseCsv(text);
  } catch (error) {
    if (error instanceof CsvError) return { ok: false, error: 'csv' };
    throw error;
  }
  const [header = [], ...rows] = records;
  const names = header.map((name) => name.trim().toLowerCase());
  const column = (...candidates: string[]): number =>
    names.findIndex((name) => candidates.includes(name));
  const url = column('url');
  const username = column('username');
  const password = column('password');
  if (url < 0 || username < 0 || password < 0) return { ok: false, error: 'columns' };
  if (rows.length > maxImportedLogins) return { ok: false, error: 'tooMany' };
  const note = column('note', 'notes');
  const created = column('timecreated');
  const lastUsed = column('timelastused');
  const logins: Login[] = [];
  let notWeb = 0;
  let invalid = 0;
  for (const row of rows) {
    const address = (row[url] ?? '').trim();
    const origin = originOf(address);
    if (origin === undefined) {
      // A scheme that is not the web, such as `android://` of Chrome, is not an error of the line.
      if (/^[a-z][a-z0-9+.-]*:\/\/\S/i.test(address) && !/^https?:/i.test(address)) notWeb += 1;
      else invalid += 1;
      continue;
    }
    const fields: PasswordFields = {
      origin,
      username: row[username] ?? '',
      password: row[password] ?? '',
      note: note < 0 ? '' : (row[note] ?? ''),
    };
    if (!fieldsFit(fields)) {
      invalid += 1;
      continue;
    }
    const times = { created: timeOf(row[created]), lastUsed: timeOf(row[lastUsed]) };
    logins.push({
      ...fields,
      ...(times.created === undefined ? {} : { created: times.created }),
      ...(times.lastUsed === undefined ? {} : { lastUsed: times.lastUsed }),
    });
  }
  return { ok: true, logins, notWeb, invalid };
}

/**
 * Writes entries as the file that Chrome exports: `name,url,username,password,note`.
 * @param entries - The entries.
 */
export function writeLoginsCsv(entries: readonly PasswordEntry[]): string {
  const sorted = entries.toSorted(
    (a, b) =>
      new URL(a.origin).hostname.localeCompare(new URL(b.origin).hostname) ||
      a.origin.localeCompare(b.origin) ||
      a.username.localeCompare(b.username),
  );
  return formatCsv([
    ['name', 'url', 'username', 'password', 'note'],
    ...sorted.map((entry) => [
      new URL(entry.origin).hostname,
      entry.origin,
      entry.username,
      entry.password,
      entry.note,
    ]),
  ]);
}

/** What merging imported passwords into the saved ones does. */
export interface MergeResult {
  /** The entries to store: the new ones and the changed ones. */
  readonly put: readonly PasswordEntry[];
  readonly added: number;
  readonly updated: number;
  /** Passwords that the vault holds already as the file has them. */
  readonly unchanged: number;
  /** Lines whose site and user name come again later in the file, which were left out. */
  readonly repeated: number;
}

/** The key that makes two entries the same: the site and the user name. */
export function entryKey(fields: Pick<PasswordFields, 'origin' | 'username'>): string {
  return `${fields.origin}\n${fields.username}`;
}

/**
 * Merges imported passwords into the saved ones. A password for a site and user name that the
 * vault holds already updates that entry instead of making a second one: it takes the new
 * password, keeps its note when the file has none, and keeps the earlier creation and the
 * later use.
 * Of the lines of the file for the same site and user name, the last one counts, and the others
 * are counted as repeated. Every entry that the import adds or changes is marked as changed now.
 * @param saved - The entries of the vault.
 * @param logins - The passwords of the file.
 * @param now - The current time.
 * @param newId - Makes the id of a new entry.
 */
export function mergeLogins(
  saved: readonly PasswordEntry[],
  logins: readonly Login[],
  now: number,
  newId: () => string,
): MergeResult {
  const byKey = new Map(saved.map((entry) => [entryKey(entry), entry]));
  const last = new Map(logins.map((login) => [entryKey(login), login]));
  const put: PasswordEntry[] = [];
  let added = 0;
  for (const [key, login] of last) {
    const found = byKey.get(key);
    if (found === undefined) {
      added += 1;
      put.push({
        id: newId(),
        origin: login.origin,
        username: login.username,
        password: login.password,
        note: login.note,
        created: login.created ?? now,
        changed: now,
        lastUsed: login.lastUsed ?? 0,
      });
    } else if (
      found.password !== login.password ||
      (login.note !== '' && found.note !== login.note)
    ) {
      put.push({
        ...found,
        password: login.password,
        note: login.note === '' ? found.note : login.note,
        changed: now,
        created: Math.min(found.created, login.created ?? found.created),
        lastUsed: Math.max(found.lastUsed, login.lastUsed ?? 0),
      });
    }
  }
  const updated = put.length - added;
  return {
    put,
    added,
    updated,
    unchanged: last.size - added - updated,
    repeated: logins.length - last.size,
  };
}
