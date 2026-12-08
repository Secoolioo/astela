import { clipboard, type WebContents } from 'electron';
import {
  CopyPassword,
  ExportPasswords,
  GetPassword,
  ImportPasswords,
  ListPasswords,
  RemovePasswords,
  UpdatePassword,
  type PasswordFailure,
} from '../shared/ipc/passwords-contracts.ts';
import type { PasswordsKept } from '../shared/ipc/settings-contracts.ts';
import { folded, matchesAll, searchWords } from '../shared/search-text.ts';
import type { SettingsService } from '../domain/settings/settings-service.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import type { WindowManager } from '../platform/electron/browser-window.ts';
import type { IpcRouter } from '../platform/electron/ipc-router.ts';
import { copyPassword } from './copied-password.ts';
import { PasswordsOfferToSaveSetting } from './core-settings.ts';
import type { PasswordVault, WriteContext } from './passwords.ts';

/** The most entries that the list returns. */
const listLimit = 5000;

/**
 * Whether a request comes from the settings page itself, where the passwords section is.
 * @param sender - The page that sent the request.
 */
function fromSettingsPage(sender: WebContents): boolean {
  try {
    return new URL(sender.getURL()).host === 'settings';
  } catch {
    return false;
  }
}

/** What the rest of the browser may do with the vault. */
export interface PasswordsHandle {
  /**
   * Clears the passwords that were saved or changed since a time, as clearing browsing data does.
   * @param since - The time in milliseconds since 1970; 0 for all.
   * @param sender - The page that asks; the page of a private window clears nothing.
   * @returns Why the passwords were kept, or `undefined` once they are cleared.
   */
  clearSince(since: number, sender: WebContents): Promise<PasswordsKept | undefined>;
}

/**
 * Connects the passwords section of the settings page to the vault: it lists, shows, edits,
 * deletes, copies, imports and exports passwords. The vault, with its key store and its
 * crypto, loads with the first call, so none of it is part of the start of the browser.
 * @param router - IPC router.
 * @param data - The data service, which keeps the sealed rows.
 * @param settings - The settings, for the policy `PasswordManagerEnabled`.
 * @param windows - Open windows, to tell private windows from the others.
 * @returns What the rest of the browser may do with the vault.
 */
export function connectPasswords(
  router: IpcRouter,
  data: DataClient,
  settings: Pick<SettingsService, 'inspect'>,
  windows: WindowManager,
): PasswordsHandle {
  let loaded: Promise<PasswordVault> | undefined;
  const vault = (): Promise<PasswordVault> => {
    loaded ??= Promise.all([import('./passwords.ts'), import('./passwords-keys.ts')]).then(
      ([{ PasswordVault: Vault }, { systemKeyStore }]) =>
        new Vault(data, systemKeyStore, () => {
          // A mandatory policy value of `false` is the one that forbids new passwords.
          const { locked, value } = settings.inspect(PasswordsOfferToSaveSetting);
          return !locked || value;
        }),
    );
    return loaded;
  };
  const contextOf = (sender: WebContents): WriteContext => ({
    privateWindow: windows.forTab(sender)?.isPrivate === true,
  });
  /** Runs a call of the page; the reasons that the vault cannot be used become answers. */
  const guarded = async <T>(
    sender: WebContents,
    work: (vault: PasswordVault) => Promise<T>,
  ): Promise<T | { readonly ok: false; readonly error: PasswordFailure }> => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page manages passwords');
    const { VaultError } = await import('./passwords.ts');
    try {
      return await work(await vault());
    } catch (error) {
      if (error instanceof VaultError) return { ok: false, error: error.kind };
      throw error;
    }
  };
  router.handle(ListPasswords, async ({ query }, { sender }) => {
    if (!fromSettingsPage(sender)) throw new Error('Only the settings page manages passwords');
    const { VaultError } = await import('./passwords.ts');
    const active = await vault();
    const base = {
      privateWindow: contextOf(sender).privateWindow,
      savingAllowed: active.savingAllowed(),
      linux: process.platform === 'linux',
    };
    if (!active.keyStorePresent()) return { ...base, state: 'no-key-store' as const, items: [] };
    try {
      const words = searchWords(query);
      const items = (await active.all())
        .filter((entry) =>
          matchesAll(folded(`${entry.origin} ${entry.username} ${entry.note}`), words),
        )
        .toSorted(
          (a, b) =>
            new URL(a.origin).host.localeCompare(new URL(b.origin).host) ||
            a.origin.localeCompare(b.origin) ||
            a.username.localeCompare(b.username),
        )
        .slice(0, listLimit)
        .map(({ id, origin, username, changed }) => ({ id, origin, username, changed }));
      return { ...base, state: 'ready' as const, items };
    } catch (error) {
      if (error instanceof VaultError) return { ...base, state: error.kind, items: [] };
      throw error;
    }
  });
  router.handle(GetPassword, ({ id }, { sender }) =>
    guarded(sender, async (active) => {
      const entry = await active.get(id);
      return entry === undefined
        ? ({ ok: false, error: 'missing' } as const)
        : ({ ok: true, entry } as const);
    }),
  );
  router.handle(UpdatePassword, ({ id, ...fields }, { sender }) =>
    guarded(sender, async (active) => {
      const result = await active.update(id, fields, contextOf(sender));
      return result.outcome === 'refused'
        ? ({ ok: false, error: result.reason } as const)
        : ({ ok: true } as const);
    }),
  );
  router.handle(RemovePasswords, ({ ids }, { sender }) =>
    guarded(sender, async (active) =>
      (await active.remove(ids, contextOf(sender)))
        ? ({ ok: true } as const)
        : ({ ok: false, error: 'private' } as const),
    ),
  );
  router.handle(CopyPassword, async ({ id, field }, { sender }) => {
    const result = await guarded(sender, async (active) => (await active.get(id))?.[field]);
    if (typeof result !== 'string') return { copied: false };
    if (field === 'password') await copyPassword(result);
    else await clipboard.writeText(result);
    return { copied: true };
  });
  router.handle(ImportPasswords, async (_request, { sender }) => {
    const result = await guarded(sender, async (active) => {
      const context = contextOf(sender);
      // An import brings new passwords, so it asks before the file dialog opens.
      if (context.privateWindow) return { ok: false, error: 'private' } as const;
      if (!active.savingAllowed()) return { ok: false, error: 'policy' } as const;
      const { pickLogins } = await import('./passwords-file.ts');
      const picked = await pickLogins(sender);
      if (!picked.ok) return picked;
      const summary = await active.importLogins(picked.logins, context);
      return 'refused' in summary
        ? ({ ok: false, error: summary.refused } as const)
        : ({
            ok: true,
            ...summary,
            notWeb: picked.notWeb,
            invalid: picked.invalid,
          } as const);
    });
    return result;
  });
  router.handle(ExportPasswords, async (_request, { sender }) =>
    guarded(sender, async (active) => {
      const entries = await active.all();
      const { saveLogins } = await import('./passwords-file.ts');
      return (await saveLogins(sender, entries))
        ? ({ ok: true, count: entries.length } as const)
        : ({ ok: false, error: 'canceled' } as const);
    }),
  );
  return {
    clearSince: async (since, sender) => {
      const { VaultError } = await import('./passwords.ts');
      try {
        return (await (await vault()).clearSince(since, contextOf(sender))) ? undefined : 'private';
      } catch (error) {
        if (error instanceof VaultError) return error.kind;
        throw error;
      }
    },
  };
}
