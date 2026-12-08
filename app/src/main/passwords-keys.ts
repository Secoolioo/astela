import { safeStorage } from 'electron';
import { VaultError, type KeyStore } from './passwords.ts';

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
 * Whether data that `safeStorage` encrypted is protected by nothing but the fixed key. On
 * Linux, Chromium marks data under the key of a keyring `v11` and data under its fixed key
 * `v10`, and it takes the fixed key when the keyring that the name of the backend promises
 * does not answer, as on a desktop without a running Secret Service; the name alone does not
 * tell. Windows and macOS mark the data of their real key stores `v10` as well, so this holds
 * on Linux alone.
 * @param wrapped - The encrypted data.
 */
function underFixedKey(wrapped: Uint8Array): boolean {
  return (
    process.platform === 'linux' && Buffer.from(wrapped.subarray(0, 3)).toString('latin1') === 'v10'
  );
}

/**
 * Protects a text with the key store of the system; on Linux, only a keyring counts.
 * @param plain - The text.
 * @throws If the key store cannot be used now, or Chromium took its fixed key on Linux.
 */
async function protect(plain: string): Promise<Uint8Array> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error('Encryption is not available');
  }
  const wrapped = await safeStorage.encryptStringAsync(plain);
  if (underFixedKey(wrapped)) throw new Error('No keyring protected the key');
  return wrapped;
}

/**
 * The key store of the system, through the asynchronous calls of Electron's `safeStorage`: the
 * keychain on macOS, DPAPI on Windows and the keyring of the desktop on Linux. The synchronous
 * calls, which Electron deprecated, are never used.
 */
export const systemKeyStore: KeyStore = {
  present: () =>
    process.platform !== 'linux' || keyrings.has(safeStorage.getSelectedStorageBackend()),
  wrap: protect,
  async unwrap(wrapped) {
    if (underFixedKey(wrapped)) {
      // A key that a keyring never protected is not used, also when it was stored before. While
      // a keyring answers, it counts as a key that the key store does not open, as does the key
      // of a profile from Windows or macOS, which has the same mark: only clearing the saved
      // passwords helps then. While none answers, the keyring is what is missing. Protecting a
      // text of no worth tells which it is.
      try {
        await protect('keyring');
      } catch {
        throw new VaultError('no-key-store', 'No keyring protects the stored key');
      }
      throw new Error('The keyring did not protect the stored key');
    }
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(wrapped));
    return { plain: result, again: shouldReEncrypt };
  },
};
