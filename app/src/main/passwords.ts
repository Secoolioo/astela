import { randomUUID } from 'node:crypto';
import * as v from 'valibot';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import { dataKeyLength, newDataKey, open, seal } from '../platform/passwords/vault-crypto.ts';
import {
  entryKey,
  fieldsFit,
  mergeLogins,
  originOf,
  type Login,
  type PasswordEntry,
  type PasswordFields,
} from '../platform/passwords/logins.ts';

/**
 * The key store of the system, which protects the data key of the vault. Its calls are
 * asynchronous, as those of Electron's `safeStorage` that it stands for.
 */
export interface KeyStore {
  /**
   * Whether the system has a key store that protects what it keeps from other programs. This
   * is cheap and never asks anyone to unlock anything.
   */
  present(): boolean;
  /**
   * Protects a text with the key store.
   * @param plain - The text.
   * @throws If the key store cannot be used now.
   */
  wrap(plain: string): Promise<Uint8Array>;
  /**
   * Reads a text that {@link KeyStore.wrap} protected.
   * @param wrapped - The protected bytes.
   * @returns The text, and whether the key store asks to protect it again.
   * @throws If the key store cannot open it, as while the keyring is locked; a
   *   {@link VaultError} when no key store protects it.
   */
  unwrap(wrapped: Uint8Array): Promise<{ readonly plain: string; readonly again: boolean }>;
}

/** Why the vault cannot be used. */
export class VaultError extends Error {
  /** `no-key-store`: the system has none. `unreadable`: it has one that does not open the key. */
  readonly kind: 'no-key-store' | 'unreadable';

  /**
   * @param kind - Why.
   * @param message - What went wrong, without any secret.
   */
  constructor(kind: 'no-key-store' | 'unreadable', message: string) {
    super(message);
    this.name = 'VaultError';
    this.kind = kind;
  }
}

/** Where a write comes from; private windows never write to the vault. */
export interface WriteContext {
  readonly privateWindow: boolean;
}

/** Why a change was not made. */
export type Refusal = 'private' | 'policy' | 'invalid' | 'duplicate' | 'missing';

/** The result of saving a password. */
export type SaveResult =
  | { readonly outcome: 'added' | 'updated' | 'unchanged'; readonly id: string }
  | { readonly outcome: 'refused'; readonly reason: Refusal };

/** What an import did. */
export interface ImportSummary {
  readonly added: number;
  readonly updated: number;
  readonly unchanged: number;
  /** Lines whose site and user name come again later in the file, which counts the last. */
  readonly repeated: number;
}

/** A data key that the key store opened, with its text and whether to protect it again. */
interface OpenedKey {
  readonly key: Uint8Array;
  readonly plain: string;
  readonly again: boolean;
}

/** What the vault seals of an entry; the id is the additional data of the seal, not part of it. */
const Stored = v.strictObject({
  origin: v.string(),
  username: v.string(),
  password: v.string(),
  note: v.string(),
  created: v.number(),
  changed: v.number(),
  lastUsed: v.number(),
});

/** The fields that a change may bring, after checking them. */
function checked(fields: PasswordFields): PasswordFields | undefined {
  const origin = originOf(fields.origin);
  const next = { ...fields, origin: origin ?? '' };
  return origin !== undefined && fieldsFit(next) ? next : undefined;
}

/**
 * The password vault: entries in `vault.db`, each sealed with AES-256-GCM under a random data
 * key that the key store of the system protects. This class runs in the browser process,
 * because only it may use the key store: the data service sees nothing but sealed rows and
 * the protected key. Entries are opened on demand and not kept; the data key stays in memory
 * after its first use. Autofill and the question to save a password use `lookup`, `save` and
 * `markUsed` (ADR 0072).
 */
export class PasswordVault {
  private readonly data: Pick<DataClient, 'call'>;
  private readonly keys: KeyStore;
  private readonly saveAllowed: () => boolean;
  private readonly clock: () => number;
  private readonly newId: () => string;
  private key: Uint8Array | undefined;
  /** The writes in line: each waits for the one before, so none loses the change of another. */
  private line: Promise<unknown> = Promise.resolve();

  /**
   * @param data - The data service, which keeps the sealed rows.
   * @param keys - The key store of the system.
   * @param saveAllowed - Whether new passwords may be saved; an organization can forbid it.
   * @param clock - The current time in milliseconds since 1970.
   * @param newId - Makes the id of a new entry.
   */
  constructor(
    data: Pick<DataClient, 'call'>,
    keys: KeyStore,
    saveAllowed: () => boolean = () => true,
    clock: () => number = Date.now,
    newId: () => string = randomUUID,
  ) {
    this.data = data;
    this.keys = keys;
    this.saveAllowed = saveAllowed;
    this.clock = clock;
    this.newId = newId;
  }

  /** Whether the system offers a key store, so that passwords can be saved. */
  keyStorePresent(): boolean {
    return this.keys.present();
  }

  /** Whether an organization allows new passwords. */
  savingAllowed(): boolean {
    return this.saveAllowed();
  }

  /**
   * Reads every entry.
   * @throws VaultError If the key store is missing or does not open the data key.
   */
  async all(): Promise<PasswordEntry[]> {
    const rows = await this.data.call('vaultRows');
    if (rows.length === 0) return [];
    const key = await this.dataKey(false);
    if (key === undefined) return [];
    const entries: PasswordEntry[] = [];
    for (const row of rows) {
      try {
        const stored = v.parse(Stored, JSON.parse(open(key, row.sealed, row.id)));
        entries.push({ id: row.id, ...stored });
      } catch {
        // A row that does not open or does not fit stays in the file, untouched, and out of
        // the list; it cannot be read here, and deleting it would be a loss.
      }
    }
    return entries;
  }

  /**
   * One entry.
   * @param id - Its id.
   */
  async get(id: string): Promise<PasswordEntry | undefined> {
    return (await this.all()).find((entry) => entry.id === id);
  }

  /**
   * The entries for a site, for filling in a form: those whose origin is the given one.
   * @param address - The address of the page, with a path if it has one.
   */
  async lookup(address: string): Promise<PasswordEntry[]> {
    const origin = originOf(address);
    if (origin === undefined) return [];
    return (await this.all()).filter((entry) => entry.origin === origin);
  }

  /**
   * Saves a password: a new entry, or the update of the entry for the same site and user name.
   * @param fields - The password to save.
   * @param context - Where the call comes from.
   * @throws VaultError If the key store is missing or does not open the data key.
   */
  save(fields: PasswordFields, context: WriteContext): Promise<SaveResult> {
    return this.exclusive(async () => {
      const refusal = this.refusal(context, true);
      const next = checked(fields);
      if (refusal !== undefined) return { outcome: 'refused', reason: refusal };
      if (next === undefined) return { outcome: 'refused', reason: 'invalid' };
      const merged = await this.merge([next]);
      const [entry] = merged.put;
      if (entry === undefined) {
        const same = (await this.all()).find((saved) => entryKey(saved) === entryKey(next));
        return { outcome: 'unchanged', id: same?.id ?? '' };
      }
      return { outcome: merged.added > 0 ? 'added' : 'updated', id: entry.id };
    });
  }

  /**
   * Imports passwords of a file.
   * @param logins - The passwords, with their origins already checked.
   * @param context - Where the call comes from.
   * @returns What changed, or why nothing did.
   * @throws VaultError If the key store is missing or does not open the data key.
   */
  importLogins(
    logins: readonly Login[],
    context: WriteContext,
  ): Promise<ImportSummary | { readonly refused: Refusal }> {
    return this.exclusive(async () => {
      const refusal = this.refusal(context, true);
      if (refusal !== undefined) return { refused: refusal };
      const { added, updated, unchanged, repeated } = await this.merge(logins);
      return { added, updated, unchanged, repeated };
    });
  }

  /**
   * Changes an entry as its owner edited it.
   * @param id - The entry.
   * @param fields - The new fields.
   * @param context - Where the call comes from.
   */
  update(id: string, fields: PasswordFields, context: WriteContext): Promise<SaveResult> {
    return this.exclusive(async () => {
      const refusal = this.refusal(context, false);
      if (refusal !== undefined) return { outcome: 'refused', reason: refusal };
      const next = checked(fields);
      if (next === undefined) return { outcome: 'refused', reason: 'invalid' };
      const entries = await this.all();
      const found = entries.find((entry) => entry.id === id);
      if (found === undefined) return { outcome: 'refused', reason: 'missing' };
      if (entries.some((entry) => entry.id !== id && entryKey(entry) === entryKey(next))) {
        return { outcome: 'refused', reason: 'duplicate' };
      }
      if (
        found.origin === next.origin &&
        found.username === next.username &&
        found.password === next.password &&
        found.note === next.note
      ) {
        return { outcome: 'unchanged', id };
      }
      await this.store([{ ...found, ...next, changed: this.clock() }]);
      return { outcome: 'updated', id };
    });
  }

  /**
   * Notes that an entry was used, for the order that autofill offers.
   * @param id - The entry.
   * @param context - Where the call comes from.
   */
  markUsed(id: string, context: WriteContext): Promise<boolean> {
    return this.exclusive(async () => {
      if (this.refusal(context, false) !== undefined) return false;
      const found = await this.get(id);
      if (found === undefined) return false;
      await this.store([{ ...found, lastUsed: this.clock() }]);
      return true;
    });
  }

  /**
   * Removes entries.
   * @param ids - Their ids.
   * @param context - Where the call comes from.
   * @returns Whether the call was allowed.
   */
  remove(ids: readonly string[], context: WriteContext): Promise<boolean> {
    return this.exclusive(async () => {
      if (this.refusal(context, false) !== undefined) return false;
      await this.data.call('vaultRemove', [...ids]);
      return true;
    });
  }

  /**
   * Removes the entries that were saved or changed since a time, as clearing browsing data
   * does. Everything goes without opening a single entry, so it works without the key store.
   * @param since - The time in milliseconds since 1970; 0 for all.
   * @param context - Where the call comes from.
   * @returns Whether the call was allowed.
   * @throws VaultError If a time range needs the entries opened, and the key store is missing
   *   or does not open the data key.
   */
  clearSince(since: number, context: WriteContext): Promise<boolean> {
    return this.exclusive(async () => {
      if (this.refusal(context, false) !== undefined) return false;
      if (since <= 0) {
        await this.data.call('vaultRemove');
        return true;
      }
      const recent = (await this.all()).filter((entry) => entry.changed >= since);
      await this.data.call(
        'vaultRemove',
        recent.map((entry) => entry.id),
      );
      return true;
    });
  }

  /** Why a write is not allowed, if it is not. */
  private refusal(context: WriteContext, adds: boolean): Refusal | undefined {
    if (context.privateWindow) return 'private';
    return adds && !this.saveAllowed() ? 'policy' : undefined;
  }

  /** Merges imported or new passwords into the saved ones and stores what changed. */
  private async merge(logins: readonly Login[]): Promise<ReturnType<typeof mergeLogins>> {
    await this.dataKey(true);
    const merged = mergeLogins(await this.all(), logins, this.clock(), this.newId);
    await this.store(merged.put);
    return merged;
  }

  /** Seals entries and stores them. */
  private async store(entries: readonly PasswordEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const key = await this.dataKey(true);
    if (key === undefined) throw new VaultError('unreadable', 'The data key is missing');
    await this.data.call(
      'vaultPut',
      entries.map(({ id, ...rest }) => ({ id, sealed: seal(key, JSON.stringify(rest), id) })),
    );
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.line.then(work, work);
    this.line = result.catch(() => undefined);
    return result;
  }

  /**
   * The data key, from memory or opened with the key store.
   * @param create - Whether to make a key when the vault has none yet, or has one that the key
   *   store does not open while no entry needs it.
   */
  private async dataKey(create: boolean): Promise<Uint8Array | undefined> {
    if (this.key !== undefined) return this.key;
    if (!this.keys.present()) throw new VaultError('no-key-store', 'The system has no key store');
    let wrapped = await this.data.call('vaultKey');
    if (wrapped === null) {
      if (!create) return undefined;
      // A key that another start stored first wins, so no entry is sealed with a lost key.
      wrapped = await this.data.call('vaultStoreKey', await this.wrapNewKey());
    }
    let opened: OpenedKey;
    try {
      opened = await this.openKey(wrapped);
    } catch (error) {
      // A key that the key store no longer opens, as after a move to another computer or a new
      // keyring, is of no use once no entry needs it, so a new one takes its place; clearing all
      // passwords is the way out. While entries need it, it stays: a locked keyring opens it
      // again once it is unlocked.
      if (!create || (await this.data.call('vaultRows')).length > 0) throw error;
      wrapped = await this.data.call('vaultStoreKey', await this.wrapNewKey(), true);
      opened = await this.openKey(wrapped);
    }
    if (opened.again) {
      try {
        await this.data.call('vaultStoreKey', await this.keys.wrap(opened.plain), true);
      } catch {
        // The old wrapping still opens; the next start asks again.
      }
    }
    this.key = opened.key;
    return opened.key;
  }

  /** Makes a new data key and protects it with the key store. */
  private async wrapNewKey(): Promise<Uint8Array> {
    try {
      return await this.keys.wrap(Buffer.from(newDataKey()).toString('base64'));
    } catch {
      throw new VaultError('no-key-store', 'The key store cannot protect the data key');
    }
  }

  /**
   * Opens a protected data key with the key store.
   * @param wrapped - The data key as the key store protected it.
   * @throws VaultError If the key store does not open it, or it is no data key.
   */
  private async openKey(wrapped: Uint8Array): Promise<OpenedKey> {
    let opened: Awaited<ReturnType<KeyStore['unwrap']>>;
    try {
      opened = await this.keys.unwrap(wrapped);
    } catch (error) {
      if (error instanceof VaultError) throw error;
      throw new VaultError('unreadable', 'The key store does not open the data key');
    }
    const key = new Uint8Array(Buffer.from(opened.plain, 'base64'));
    if (key.length !== dataKeyLength) {
      throw new VaultError('unreadable', 'The stored data key has the wrong length');
    }
    return { key, ...opened };
  }
}
