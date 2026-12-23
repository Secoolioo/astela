import type { SettingsService } from '../domain/settings/settings-service.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import { PasswordsOfferToSaveSetting } from './core-settings.ts';
import type { PasswordVault } from './passwords.ts';

let loaded: Promise<PasswordVault> | undefined;

/** How many calls that change the vault it sent to the data service. */
let writes = 0;

/**
 * How many times the vault was changed since the browser started, or the key that opens it:
 * what was read of the vault before the number changed may be out of date. It counts the calls
 * to the data service, through which every change goes, whoever made it.
 */
export function vaultWrites(): number {
  return writes;
}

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
  // Every call but the two that read the vault changes it.
  const counted: Pick<DataClient, 'call'> = {
    call: (method, ...params) => {
      if (method !== 'vaultRows' && method !== 'vaultKey') writes += 1;
      return data.call(method, ...params);
    },
  };
  loaded ??= Promise.all([import('./passwords.ts'), import('./passwords-keys.ts')]).then(
    ([{ PasswordVault: Vault }, { systemKeyStore }]) =>
      new Vault(counted, systemKeyStore, () => {
        // A mandatory policy value of `false` is the one that forbids new passwords.
        const { locked, value } = settings.inspect(PasswordsOfferToSaveSetting);
        return !locked || value;
      }),
  );
  return loaded;
}
