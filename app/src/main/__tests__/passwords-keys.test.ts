import { afterEach, describe, expect, it, vi } from 'vitest';
import { VaultError } from '../passwords.ts';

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
