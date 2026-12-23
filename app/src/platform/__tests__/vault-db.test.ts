import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { answer, type DataRequest } from '../data/data-protocol.ts';
import { ProfileDatabase } from '../data/profile-db.ts';
import { VaultDatabase, vaultSchemaVersion } from '../data/vault-db.ts';

/** A call of the data service. */
const request = (method: string, params: unknown[]): DataRequest =>
  ({ id: 1, method, params }) as DataRequest;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempFile = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'vault-'));
  dirs.push(dir);
  return join(dir, 'vault.db');
};

describe('VaultDatabase', () => {
  it('keeps the wrapped key, and keeps the first one unless it is told to replace it', () => {
    const vault = new VaultDatabase(':memory:');
    expect(vault.vaultKey()).toBeNull();
    expect([...vault.vaultStoreKey(Uint8Array.of(1, 2, 3))]).toEqual([1, 2, 3]);
    expect([...vault.vaultStoreKey(Uint8Array.of(9, 9))]).toEqual([1, 2, 3]);
    expect([...vault.vaultStoreKey(Uint8Array.of(9, 9), true)]).toEqual([9, 9]);
    vault.close();
  });

  it('stores, replaces and removes sealed rows', () => {
    const vault = new VaultDatabase(':memory:');
    vault.vaultPut([
      { id: 'a', sealed: Uint8Array.of(1) },
      { id: 'b', sealed: Uint8Array.of(2) },
    ]);
    vault.vaultPut([{ id: 'a', sealed: Uint8Array.of(3) }]);
    expect(
      vault
        .vaultRows()
        .map((row) => [row.id, [...row.sealed]])
        .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['a', [3]],
      ['b', [2]],
    ]);
    vault.vaultRemove(['a']);
    expect(vault.vaultRows().map((row) => row.id)).toEqual(['b']);
    vault.vaultRemove();
    expect(vault.vaultRows()).toEqual([]);
    vault.close();
  });

  it('runs in the data service protocol next to the profile database, and only with a vault', () => {
    const profile = new ProfileDatabase(':memory:');
    const vault = new VaultDatabase(':memory:');
    const importer = { findBrowsers: () => [], importBrowser: () => undefined } as never;
    expect(answer(profile, importer, request('vaultKey', []), vault)).toEqual({
      id: 1,
      result: null,
    });
    expect(answer(profile, importer, request('vaultKey', [])).error).toMatch(/Unknown/);
    profile.close();
    vault.close();
  });

  it('is readable by the user alone, with its write-ahead log, and holds no plain text', () => {
    const path = tempFile();
    const vault = new VaultDatabase(path);
    vault.vaultPut([{ id: 'a', sealed: Uint8Array.of(1, 2, 3) }]);
    const files = [path, `${path}-wal`].filter((file) => existsSync(file));
    expect(files.length).toBeGreaterThan(0);
    // The modes of Windows are not those of the user alone.
    const open = files.filter((file) => (statSync(file).mode & 0o077) !== 0);
    expect(process.platform === 'win32' ? [] : open).toEqual([]);
    vault.close();
    expect(readFileSync(path).includes('password')).toBe(false);
    const db = new DatabaseSync(path);
    expect(db.prepare('PRAGMA user_version').get()?.['user_version']).toBe(vaultSchemaVersion);
    db.close();
  });

  it('refuses a vault of a newer version instead of changing it', () => {
    const path = tempFile();
    new VaultDatabase(path).close();
    const db = new DatabaseSync(path);
    db.exec(`PRAGMA user_version = ${vaultSchemaVersion + 1}`);
    db.close();
    expect(() => new VaultDatabase(path)).toThrow(/newer schema/);
  });
});
