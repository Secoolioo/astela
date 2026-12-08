import { describe, expect, it, vi } from 'vitest';
import type { SettingsService } from '../../domain/settings/settings-service.ts';
import { VaultDatabase } from '../../platform/data/vault-db.ts';
import type { DataClient } from '../../platform/electron/data-service-client.ts';

vi.mock('../passwords-keys.ts', () => ({
  // A key store that wraps by reversing the bytes.
  systemKeyStore: {
    present: () => true,
    wrap: (plain: string) => Promise.resolve(Buffer.from(Buffer.from(plain).toReversed())),
    unwrap: (wrapped: Uint8Array) =>
      Promise.resolve({
        plain: Buffer.from(Buffer.from(wrapped).toReversed()).toString(),
        again: false,
      }),
  },
}));

const { passwordVault, vaultWrites } = await import('../password-vault.ts');

/** The data service of a profile whose vault is in memory. */
function dataOf(db: VaultDatabase): DataClient {
  return {
    call: (method: string, ...params: unknown[]) =>
      Promise.resolve(Reflect.apply(Reflect.get(db, method) as () => unknown, db, params)),
  } as unknown as DataClient;
}

/** Settings without a policy for the passwords. */
const settings = {
  inspect: () => ({ locked: false, value: true }),
} as unknown as Pick<SettingsService, 'inspect'>;

const regular = { privateWindow: false };

const site = 'https://example.com';

/**
 * How many times an action changed the vault, by its count of changes.
 * @param action - What the vault does.
 */
async function changes(action: () => Promise<unknown>): Promise<number> {
  const before = vaultWrites();
  await action();
  return vaultWrites() - before;
}

describe('vaultWrites', () => {
  it('counts every change of the vault, and none of its reads', async () => {
    const vault = await passwordVault(dataOf(new VaultDatabase(':memory:')), settings);
    const login = { origin: site, username: 'ana', password: 'pw', note: '' };
    expect(await changes(() => vault.lookup(site))).toBe(0);
    expect(await changes(() => vault.save(login, regular))).toBeGreaterThan(0);
    const [entry] = await vault.lookup(site);
    if (entry === undefined) throw new Error('The password was not saved');
    expect(await changes(() => vault.all())).toBe(0);
    expect(await changes(() => vault.lookup(site))).toBe(0);
    expect(await changes(() => vault.markUsed(entry.id, regular))).toBeGreaterThan(0);
    const other = { ...entry, password: 'other' };
    expect(await changes(() => vault.update(entry.id, other, regular))).toBeGreaterThan(0);
    expect(await changes(() => vault.remove([entry.id], regular))).toBeGreaterThan(0);
    expect(await changes(() => vault.clearSince(0, regular))).toBeGreaterThan(0);
  });
});
