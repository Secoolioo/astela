import { safeStorage } from 'electron';
import type { KeyStore } from './passwords.ts';

/**
 * The backends of `safeStorage` on Linux that keep the key in a keyring of the desktop. The
 * others, `basic_text` and `unknown`, protect nothing: they derive the key from a fixed text.
 */
const keyrings: ReadonlySet<string> = new Set([
  'gnome_libsecret',
  'kwallet',
  'kwallet5',
  'kwallet6',
]);

/**
 * The key store of the system, through the asynchronous calls of Electron's `safeStorage`: the
 * keychain on macOS, DPAPI on Windows and the keyring of the desktop on Linux. The synchronous
 * calls, which Electron deprecated, are never used.
 */
export const systemKeyStore: KeyStore = {
  present: () =>
    process.platform !== 'linux' || keyrings.has(safeStorage.getSelectedStorageBackend()),
  async wrap(plain) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new Error('Encryption is not available');
    }
    return safeStorage.encryptStringAsync(plain);
  },
  async unwrap(wrapped) {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(wrapped));
    return { plain: result, again: shouldReEncrypt };
  },
};
