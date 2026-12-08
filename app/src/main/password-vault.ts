import type { SettingsService } from '../domain/settings/settings-service.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import { PasswordsOfferToSaveSetting } from './core-settings.ts';
import type { PasswordVault } from './passwords.ts';

let loaded: Promise<PasswordVault> | undefined;

/**
 * The password vault of the browser, with its key store and its crypto, which load with its
 * first use, so none of it is part of the start of the browser. The passwords section of the
 * settings page and the sign-in forms of web pages share it, so that its writes stay in one line.
 * @param data - The data service, which keeps the sealed rows.
 * @param settings - The settings, for the policy `PasswordManagerEnabled`.
 */
export function passwordVault(
  data: DataClient,
  settings: Pick<SettingsService, 'inspect'>,
): Promise<PasswordVault> {
  loaded ??= Promise.all([import('./passwords.ts'), import('./passwords-keys.ts')]).then(
    ([{ PasswordVault: Vault }, { systemKeyStore }]) =>
      new Vault(data, systemKeyStore, () => {
        // A mandatory policy value of `false` is the one that forbids new passwords.
        const { locked, value } = settings.inspect(PasswordsOfferToSaveSetting);
        return !locked || value;
      }),
  );
  return loaded;
}
