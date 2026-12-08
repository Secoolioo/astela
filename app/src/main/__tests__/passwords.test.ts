import { describe, expect, it } from 'vitest';
import { VaultDatabase } from '../../platform/data/vault-db.ts';
import type { DataClient } from '../../platform/electron/data-service-client.ts';
import { PasswordVault, VaultError } from '../passwords.ts';

/**
 * A key store that wraps by reversing the bytes after the name of its computer, and can be
 * switched off or locked; it opens only what it wrapped on its own computer.
 */
class FakeKeys {
  present = true;
  locked = false;
  again = false;
  wraps = 0;
  computer = 'a';
  wrap(plain: string): Promise<Uint8Array> {
    this.wraps += 1;
    return Promise.resolve(Buffer.from(Buffer.from(this.computer + plain).toReversed()));
  }
  unwrap(wrapped: Uint8Array): Promise<{ plain: string; again: boolean }> {
    const text = Buffer.from(Buffer.from(wrapped).toReversed()).toString();
    if (this.locked || !text.startsWith(this.computer)) {
      return Promise.reject(new Error('locked'));
    }
    return Promise.resolve({ plain: text.slice(this.computer.length), again: this.again });
  }
}

function setup(options: { saveAllowed?: () => boolean } = {}): {
  vault: PasswordVault;
  db: VaultDatabase;
  keys: FakeKeys;
  time: { now: number };
} {
  const db = new VaultDatabase(':memory:');
  const keys = new FakeKeys();
  const data = {
    call: (method: string, ...params: unknown[]) =>
      Promise.resolve(Reflect.apply(Reflect.get(db, method) as () => unknown, db, params)),
  } as unknown as DataClient;
  const time = { now: 1000 };
  let next = 0;
  const vault = new PasswordVault(
    data,
    { present: () => keys.present, wrap: (p) => keys.wrap(p), unwrap: (w) => keys.unwrap(w) },
    options.saveAllowed ?? (() => true),
    () => time.now,
    () => `id-${(next += 1)}`,
  );
  return { vault, db, keys, time };
}

const regular = { privateWindow: false };
const site = { origin: 'https://example.com/login', username: 'ana', password: 'pw1', note: '' };

describe('PasswordVault', () => {
  it('saves and finds a password by origin, and stores nothing readable', async () => {
    const { vault, db } = setup();
    expect(await vault.save(site, regular)).toEqual({ outcome: 'added', id: 'id-1' });
    expect((await vault.lookup('https://example.com/other/page'))[0]).toMatchObject({
      origin: 'https://example.com',
      username: 'ana',
      password: 'pw1',
    });
    expect(await vault.lookup('https://other.example/')).toEqual([]);
    const rows = db.vaultRows();
    expect(rows).toHaveLength(1);
    for (const row of rows) {
      const bytes = Buffer.from(row.sealed);
      expect(['pw1', 'ana', 'example.com'].some((text) => bytes.includes(text))).toBe(false);
    }
    expect(Buffer.from(db.vaultKey() ?? []).includes('pw1')).toBe(false);
  });

  it('updates the entry of the same site and user name, and marks it as changed', async () => {
    const { vault, time } = setup();
    await vault.save(site, regular);
    time.now = 5000;
    expect(await vault.save({ ...site, password: 'pw2', note: 'n' }, regular)).toEqual({
      outcome: 'updated',
      id: 'id-1',
    });
    expect(await vault.save({ ...site, password: 'pw2', note: 'n' }, regular)).toMatchObject({
      outcome: 'unchanged',
    });
    expect(await vault.all()).toEqual([
      {
        id: 'id-1',
        origin: 'https://example.com',
        username: 'ana',
        password: 'pw2',
        note: 'n',
        created: 1000,
        changed: 5000,
        lastUsed: 0,
      },
    ]);
  });

  it('writes nothing for a private window, and marks nothing as used there', async () => {
    const { vault, db } = setup();
    expect(await vault.save(site, { privateWindow: true })).toEqual({
      outcome: 'refused',
      reason: 'private',
    });
    expect(db.vaultKey()).toBeNull();
    expect(db.vaultRows()).toEqual([]);
    await vault.save(site, regular);
    expect(await vault.markUsed('id-1', { privateWindow: true })).toBe(false);
    expect(await vault.remove(['id-1'], { privateWindow: true })).toBe(false);
    expect(await vault.update('id-1', site, { privateWindow: true })).toEqual({
      outcome: 'refused',
      reason: 'private',
    });
    expect((await vault.all())[0]?.lastUsed).toBe(0);
    expect(await vault.markUsed('id-1', regular)).toBe(true);
    expect((await vault.all())[0]?.lastUsed).toBe(1000);
  });

  it('saves no new password when the organization forbids it, but still edits and deletes', async () => {
    let allowed = true;
    const { vault } = setup({ saveAllowed: () => allowed });
    await vault.save(site, regular);
    allowed = false;
    expect(await vault.save({ ...site, username: 'bo' }, regular)).toEqual({
      outcome: 'refused',
      reason: 'policy',
    });
    expect(await vault.importLogins([{ ...site, username: 'bo' }], regular)).toEqual({
      refused: 'policy',
    });
    expect(await vault.update('id-1', { ...site, password: 'new' }, regular)).toMatchObject({
      outcome: 'updated',
    });
    expect(await vault.all()).toHaveLength(1);
    expect(await vault.remove(['id-1'], regular)).toBe(true);
    expect(await vault.all()).toEqual([]);
  });

  it('refuses invalid fields and an edit that collides with another entry', async () => {
    const { vault } = setup();
    expect(await vault.save({ ...site, origin: 'ftp://example.com' }, regular)).toMatchObject({
      outcome: 'refused',
      reason: 'invalid',
    });
    expect(await vault.save({ ...site, password: '' }, regular)).toMatchObject({
      reason: 'invalid',
    });
    await vault.save(site, regular);
    await vault.save({ ...site, username: 'bo' }, regular);
    expect(await vault.update('id-2', site, regular)).toEqual({
      outcome: 'refused',
      reason: 'duplicate',
    });
    expect(await vault.update('nope', site, regular)).toEqual({
      outcome: 'refused',
      reason: 'missing',
    });
  });

  it('imports with the merge rules and reports what changed', async () => {
    const { vault } = setup();
    await vault.save(site, regular);
    const summary = await vault.importLogins(
      [
        { ...site, origin: 'https://example.com', password: 'changed' },
        { ...site, origin: 'https://example.com', username: 'bo' },
        { ...site, origin: 'https://example.com', username: 'bo' },
      ],
      regular,
    );
    expect(summary).toEqual({ added: 1, updated: 1, unchanged: 0, repeated: 1 });
    expect(await vault.all()).toHaveLength(2);
  });

  it('marks what an import adds or changes as changed now, so clearing its time removes it', async () => {
    const { vault, time } = setup();
    await vault.save(site, regular);
    time.now = 10 * 60 * 60 * 1000;
    // A file of Firefox gives the times of the other browser.
    const old = { created: 500, lastUsed: 600 };
    await vault.importLogins(
      [
        { ...site, origin: 'https://example.com', password: 'changed', ...old },
        { ...site, origin: 'https://other.example', ...old },
      ],
      regular,
    );
    expect(
      (await vault.all()).map(({ created, changed, lastUsed }) => [created, changed, lastUsed]),
    ).toEqual([
      [500, time.now, 600],
      [500, time.now, 600],
    ]);
    await vault.clearSince(time.now - 60 * 60 * 1000, regular);
    expect(await vault.all()).toEqual([]);
  });

  it('never saves without a key store, and says so', async () => {
    const { vault, keys } = setup();
    keys.present = false;
    await expect(vault.save(site, regular)).rejects.toMatchObject({ kind: 'no-key-store' });
    expect(vault.keyStorePresent()).toBe(false);
    keys.present = true;
    expect(await vault.all()).toEqual([]);
  });

  it('says that no key store protects the key when the key store says so', async () => {
    const { vault, db } = setup();
    await vault.save(site, regular);
    const again = new PasswordVault(
      {
        call: (m: string, ...p: unknown[]) =>
          Promise.resolve(Reflect.apply(Reflect.get(db, m), db, p)),
      } as unknown as DataClient,
      {
        present: () => true,
        wrap: () => Promise.reject(new Error('no keyring')),
        unwrap: () => Promise.reject(new VaultError('no-key-store', 'No keyring protects it')),
      },
    );
    await expect(again.all()).rejects.toMatchObject({ kind: 'no-key-store' });
    await expect(again.importLogins([site], regular)).rejects.toMatchObject({
      kind: 'no-key-store',
    });
    expect(db.vaultRows()).toHaveLength(1);
  });

  it('replaces a key that the key store no longer opens once no entry needs it', async () => {
    const { vault, db, keys } = setup();
    await vault.save(site, regular);
    const stored = db.vaultKey();
    // The profile moved to another computer, whose key store does not open the key.
    keys.computer = 'b';
    const moved = (): PasswordVault =>
      new PasswordVault(
        {
          call: (m: string, ...p: unknown[]) =>
            Promise.resolve(Reflect.apply(Reflect.get(db, m), db, p)),
        } as unknown as DataClient,
        { present: () => true, wrap: (p) => keys.wrap(p), unwrap: (w) => keys.unwrap(w) },
      );
    const there = moved();
    await expect(there.all()).rejects.toMatchObject({ kind: 'unreadable' });
    // While entries need the key, it stays, as a locked keyring opens it again later.
    await expect(there.importLogins([site], regular)).rejects.toMatchObject({
      kind: 'unreadable',
    });
    expect(db.vaultKey()).toEqual(stored);
    // Clearing all passwords needs no key, and then a new key takes the place of the old one.
    expect(await there.clearSince(0, regular)).toBe(true);
    expect(await there.importLogins([{ ...site, password: 'new' }], regular)).toMatchObject({
      added: 1,
    });
    expect(db.vaultKey()).not.toEqual(stored);
    expect((await moved().all()).map((entry) => entry.password)).toEqual(['new']);
  });

  it('reports a key store that does not open the key, and keeps the entries', async () => {
    const { vault, keys, db } = setup();
    await vault.save(site, regular);
    const again = new PasswordVault(
      {
        call: (m: string, ...p: unknown[]) =>
          Promise.resolve(Reflect.apply(Reflect.get(db, m), db, p)),
      } as unknown as DataClient,
      {
        present: () => true,
        wrap: (p) => keys.wrap(p),
        unwrap: () => Promise.reject(new Error('locked')),
      },
    );
    await expect(again.all()).rejects.toBeInstanceOf(VaultError);
    await expect(again.all()).rejects.toMatchObject({ kind: 'unreadable' });
    expect(db.vaultRows()).toHaveLength(1);
  });

  it('skips a row that was changed, and keeps it', async () => {
    const { vault, db } = setup();
    await vault.save(site, regular);
    await vault.save({ ...site, username: 'bo' }, regular);
    const [first] = db.vaultRows();
    const broken = Uint8Array.from(first?.sealed ?? []);
    broken[20] = (broken[20] ?? 0) ^ 1;
    db.vaultPut([{ id: first?.id ?? '', sealed: broken }]);
    expect(await vault.all()).toHaveLength(1);
    expect(db.vaultRows()).toHaveLength(2);
  });

  it('wraps the key again when the key store asks, and keeps working', async () => {
    const { vault, keys, db } = setup();
    await vault.save(site, regular);
    expect(keys.wraps).toBe(1);
    keys.again = true;
    const restarted = new PasswordVault(
      {
        call: (m: string, ...p: unknown[]) =>
          Promise.resolve(Reflect.apply(Reflect.get(db, m), db, p)),
      } as unknown as DataClient,
      {
        present: () => true,
        wrap: (plain) => keys.wrap(plain),
        unwrap: (wrapped) => keys.unwrap(wrapped),
      },
    );
    expect(await restarted.all()).toHaveLength(1);
    expect(keys.wraps).toBe(2);
  });

  it('clears the entries changed since a time, or all of them without a key store', async () => {
    const { vault, keys, time } = setup();
    await vault.save(site, regular);
    time.now = 5000;
    await vault.save({ ...site, username: 'bo' }, regular);
    expect(await vault.clearSince(3000, regular)).toBe(true);
    expect((await vault.all()).map((entry) => entry.username)).toEqual(['ana']);
    keys.present = false;
    await vault.clearSince(0, regular);
    keys.present = true;
    expect(await vault.all()).toEqual([]);
  });

  it('clears nothing for a private window', async () => {
    const { vault } = setup();
    await vault.save(site, regular);
    expect(await vault.clearSince(0, { privateWindow: true })).toBe(false);
    expect(await vault.clearSince(1, { privateWindow: true })).toBe(false);
    expect(await vault.all()).toHaveLength(1);
  });
});
