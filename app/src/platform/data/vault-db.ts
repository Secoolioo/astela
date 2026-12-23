import { DatabaseSync } from 'node:sqlite';
import { keepDatabasePrivate } from './profile-db.ts';

/** A row of the vault: the id of an entry and the entry as the main process sealed it. */
export interface VaultRow {
  readonly id: string;
  readonly sealed: Uint8Array;
}

/** Schema changes in order; the index plus one is the schema version after the step. */
const migrations: readonly string[] = [
  // One row for the data key, which the key store of the system wrapped, and one row for each
  // entry, whose content is only ever ciphertext.
  `CREATE TABLE vault_key (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     wrapped BLOB NOT NULL
   );
   CREATE TABLE entries (
     id TEXT PRIMARY KEY,
     sealed BLOB NOT NULL
   );`,
];

/** The schema version that this build writes. */
export const vaultSchemaVersion = migrations.length;

/**
 * The password vault `vault.db`. It holds the data key in the form that the key store of the
 * system made of it, and each entry as one sealed blob; it never sees a secret, because the
 * browser process seals and opens the entries (ADR 0072).
 * Like `profile.db`, it runs in the data service, is readable by the user alone with its
 * write-ahead log, and changes its schema by numbered migrations. Deleted rows are overwritten
 * in the file.
 */
export class VaultDatabase {
  private readonly db: DatabaseSync;

  /**
   * @param path - Path of `vault.db`, or `:memory:` in tests.
   */
  constructor(path: string) {
    if (path !== ':memory:') keepDatabasePrivate(path, vaultSchemaVersion);
    this.db = new DatabaseSync(path);
    const version = Number(this.db.prepare('PRAGMA user_version').get()?.['user_version'] ?? 0);
    if (version > vaultSchemaVersion) {
      // A newer version wrote it; an older one must not change what it does not understand.
      this.db.close();
      throw new Error(`The vault has a newer schema (${version})`);
    }
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON;');
    for (let step = version; step < vaultSchemaVersion; step += 1) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(migrations[step] ?? '');
        this.db.exec(`PRAGMA user_version = ${step + 1}`);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  /** The wrapped data key, or `null` while the vault has none. */
  vaultKey(): Uint8Array | null {
    const row = this.db.prepare('SELECT wrapped FROM vault_key WHERE id = 1').get();
    return row === undefined ? null : toBytes(row['wrapped']);
  }

  /**
   * Stores the wrapped data key. Without `replace`, an existing key stays, so two starts that
   * race never leave entries sealed with a key that is gone.
   * @param wrapped - The data key as the key store of the system wrapped it.
   * @param replace - Whether the new key takes the place of the stored one, as when the key
   *   store asks to wrap it again.
   * @returns The wrapped key that the vault holds now.
   */
  vaultStoreKey(wrapped: Uint8Array, replace = false): Uint8Array {
    this.db
      .prepare(
        replace
          ? 'INSERT OR REPLACE INTO vault_key(id, wrapped) VALUES (1, ?)'
          : 'INSERT OR IGNORE INTO vault_key(id, wrapped) VALUES (1, ?)',
      )
      .run(wrapped);
    return this.vaultKey() ?? wrapped;
  }

  /** All entries, as sealed. */
  vaultRows(): VaultRow[] {
    return this.db
      .prepare('SELECT id, sealed FROM entries')
      .all()
      .map((row) => ({ id: String(row['id']), sealed: toBytes(row['sealed']) }));
  }

  /**
   * Stores sealed entries, each replacing the row of its id, in one transaction.
   * @param rows - The entries.
   */
  vaultPut(rows: readonly VaultRow[]): void {
    this.db.exec('BEGIN');
    try {
      const put = this.db.prepare('INSERT OR REPLACE INTO entries(id, sealed) VALUES (?, ?)');
      for (const row of rows) put.run(row.id, row.sealed);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /**
   * Removes entries.
   * @param ids - Their ids; with none, every entry goes.
   */
  vaultRemove(ids?: readonly string[]): void {
    if (ids === undefined) {
      this.db.exec('DELETE FROM entries');
      return;
    }
    this.db.exec('BEGIN');
    try {
      const remove = this.db.prepare('DELETE FROM entries WHERE id = ?');
      for (const id of ids) remove.run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Closes the database. */
  close(): void {
    this.db.close();
  }
}

/** A blob of SQLite as bytes. */
function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  throw new Error('The vault holds a value that is not a blob');
}
