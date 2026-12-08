import type { MainProcess } from './harness.ts';

/**
 * Fakes the keyring of a desktop in the browser process. The test machine has no keyring, so
 * Chromium marks what it protects `v10`, for its fixed key; the faked keyring marks it with its
 * own mark instead, as a keyring marks it `v11`, and opens only what it marked so.
 * @param main - The browser process.
 * @param backend - The backend that `safeStorage` names, such as `gnome_libsecret`.
 * @param mark - The mark of the keyring, such as `v11a`; with none, only the name is faked.
 * @returns Once the keyring is in place.
 */
export async function fakeKeyring(main: MainProcess, backend: string, mark: string): Promise<void> {
  await main.evaluate(
    ({ safeStorage }, [name, keyringMark]) => {
      (safeStorage as { getSelectedStorageBackend: () => string }).getSelectedStorageBackend = () =>
        name;
      if (keyringMark === '') return;
      const encrypt = safeStorage.encryptStringAsync.bind(safeStorage);
      const decrypt = safeStorage.decryptStringAsync.bind(safeStorage);
      const tag = Buffer.from(keyringMark);
      safeStorage.encryptStringAsync = async (text) =>
        Buffer.concat([tag, (await encrypt(text)).subarray(3)]);
      safeStorage.decryptStringAsync = (data) =>
        data.subarray(0, tag.length).equals(tag)
          ? decrypt(Buffer.concat([Buffer.from('v10'), data.subarray(tag.length)]))
          : Promise.reject(new Error('Another keyring protected this'));
    },
    [backend, mark] as const,
  );
}
