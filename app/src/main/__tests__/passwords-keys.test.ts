import { afterEach, describe, expect, it, vi } from 'vitest';
import { VaultDatabase } from '../../platform/data/vault-db.ts';
import type { DataClient } from '../../platform/electron/data-service-client.ts';
import { PasswordVault, VaultError } from '../passwords.ts';

/** What `safeStorage` of the test makes of a text: the tag of the key, then the text. */
const storage = vi.hoisted(() => ({
  tag: 'v11',
  decrypted: [] as string[],
}));

vi.mock('electron', () => ({
  safeStorage: {
    getSelectedStorageBackend: () => 'gnome_libsecret',
    isAsyncEncryptionAvailable: () => Promise.resolve(true),
    encryptStringAsync: (plain: string) => Promise.resolve(Buffer.from(`${storage.tag}${plain}`)),
    decryptStringAsync: (wrapped: Buffer) => {
      const text = wrapped.toString();
      storage.decrypted.push(text);
      if (!text.startsWith(storage.tag)) return Promise.reject(new Error('Wrong key'));
      return Promise.resolve({ result: text.slice(3), shouldReEncrypt: false });
    },
  },
}));

const platform = Object.getOwnPropertyDescriptor(process, 'platform');

/** Lets the code see another system. */
function runOn(system: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: system });
}

afterEach(() => {
  if (platform !== undefined) Object.defineProperty(process, 'platform', platform);
  storage.tag = 'v11';
  storage.decrypted = [];
});

describe('systemKeyStore', () => {
  it('protects and opens a key that a keyring of Linux holds', async () => {
    runOn('linux');
    const { systemKeyStore } = await import('../passwords-keys.ts');
    const wrapped = await systemKeyStore.wrap('key');
    expect(Buffer.from(wrapped).toString()).toBe('v11key');
    expect(await systemKeyStore.unwrap(wrapped)).toEqual({ plain: 'key', again: false });
  });

  it('refuses a key under the fixed key of Linux, whatever the name of the backend says', async () => {
    runOn('linux');
    const { systemKeyStore } = await import('../passwords-keys.ts');
    // The keyring that the name promises did not answer, so Chromium took its fixed key.
    storage.tag = 'v10';
    expect(systemKeyStore.present()).toBe(true);
    await expect(systemKeyStore.wrap('key')).rejects.toThrow('No keyring protected the key');
    // A stored key with that mark is not used either.
    const refused = systemKeyStore.unwrap(Buffer.from('v10key'));
    await expect(refused).rejects.toBeInstanceOf(VaultError);
    await expect(refused).rejects.toMatchObject({ kind: 'no-key-store' });
    expect(storage.decrypted).toEqual([]);
  });

  it('says that a keyring which answers does not open a stored key marked v10, as one from Windows or macOS, and lets it go with the passwords', async () => {
    runOn('linux');
    const { systemKeyStore } = await import('../passwords-keys.ts');
    const db = new VaultDatabase(':memory:');
    const data = {
      call: (method: string, ...params: unknown[]) =>
        Promise.resolve(Reflect.apply(Reflect.get(db, method) as () => unknown, db, params)),
    } as unknown as DataClient;
    const vault = (): PasswordVault => new PasswordVault(data, systemKeyStore);
    const regular = { privateWindow: false };
    const site = { origin: 'https://example.com', username: 'ana', password: 'pw1', note: '' };
    await vault().save(site, regular);
    // The profile comes from Windows or macOS, whose key stores mark their keys v10 as well.
    db.vaultStoreKey(Buffer.from('v10key'), true);
    // The keyring answers, so starting it does not help: the key is one that it does not open.
    await expect(vault().all()).rejects.toMatchObject({ kind: 'unreadable' });
    // Without a keyring that answers, the keyring is what is missing.
    storage.tag = 'v10';
    await expect(vault().all()).rejects.toMatchObject({ kind: 'no-key-store' });
    // Clearing all passwords lets a new key that the keyring protects take its place.
    storage.tag = 'v11';
    const cleared = vault();
    expect(await cleared.clearSince(0, regular)).toBe(true);
    expect(await cleared.save(site, regular)).toMatchObject({ outcome: 'added' });
    expect(Buffer.from(db.vaultKey() ?? []).toString('latin1')).toMatch(/^v11/);
    // The key marked v10 was never opened.
    expect(storage.decrypted.filter((text) => text.startsWith('v10'))).toEqual([]);
  });

  it('says that the keyring is missing while none answers for a key that one protects, and that the key is lost while one answers', async () => {
    runOn('linux');
    const { systemKeyStore } = await import('../passwords-keys.ts');
    const wrapped = Buffer.from('v11key');
    // The keyring does not run or stays locked, so Chromium has only its fixed key.
    storage.tag = 'v10';
    await expect(systemKeyStore.unwrap(wrapped)).rejects.toMatchObject({ kind: 'no-key-store' });
    // Another keyring answers, as after a reset or on another computer.
    storage.tag = 'v11 of another keyring';
    await expect(systemKeyStore.unwrap(wrapped)).rejects.toThrow('Wrong key');
    // The other systems have no keyring to ask for.
    runOn('darwin');
    storage.tag = 'v10';
    await expect(systemKeyStore.unwrap(wrapped)).rejects.toThrow('Wrong key');
  });

  it('takes keys marked v10 on Windows and macOS, whose key stores mark their keys so', async () => {
    const { systemKeyStore } = await import('../passwords-keys.ts');
    storage.tag = 'v10';
    for (const system of ['win32', 'darwin'] as const) {
      runOn(system);
      const wrapped = await systemKeyStore.wrap('key');
      expect(await systemKeyStore.unwrap(wrapped)).toEqual({ plain: 'key', again: false });
    }
  });
});
