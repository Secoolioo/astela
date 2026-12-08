import { describe, expect, it } from 'vitest';
import {
  VaultCryptoError,
  dataKeyLength,
  newDataKey,
  open,
  seal,
} from '../passwords/vault-crypto.ts';

describe('vault crypto', () => {
  it('opens what it sealed', () => {
    const key = newDataKey();
    expect(key.length).toBe(dataKeyLength);
    const text = JSON.stringify({ password: 'pässwörd 🔑', note: 'a\nb' });
    expect(open(key, seal(key, text, 'row-1'), 'row-1')).toBe(text);
    expect(open(key, seal(key, '', 'row-1'), 'row-1')).toBe('');
  });

  it('does not open with another key', () => {
    const sealed = seal(newDataKey(), 'secret', 'row-1');
    expect(() => open(newDataKey(), sealed, 'row-1')).toThrow(VaultCryptoError);
  });

  it('does not open under the id of another row', () => {
    const key = newDataKey();
    const sealed = seal(key, 'secret', 'row-1');
    expect(() => open(key, sealed, 'row-2')).toThrow(VaultCryptoError);
  });

  it('uses a new initialization vector for every write, also for the same text', () => {
    const key = newDataKey();
    const ivs = new Set<string>();
    const bodies = new Set<string>();
    for (let count = 0; count < 500; count += 1) {
      const sealed = seal(key, 'same text', 'row-1');
      ivs.add(Buffer.from(sealed.subarray(1, 13)).toString('hex'));
      bodies.add(Buffer.from(sealed).toString('hex'));
    }
    expect(ivs.size).toBe(500);
    expect(bodies.size).toBe(500);
  });

  it('detects a changed byte anywhere in the sealed entry', () => {
    const key = newDataKey();
    const sealed = seal(key, 'a secret that is long enough', 'row-1');
    for (let index = 0; index < sealed.length; index += 1) {
      const changed = Uint8Array.from(sealed);
      changed[index] = (changed[index] ?? 0) ^ 1;
      expect(() => open(key, changed, 'row-1')).toThrow(VaultCryptoError);
    }
  });

  it('refuses truncated entries and keys of the wrong length', () => {
    const key = newDataKey();
    const sealed = seal(key, 'secret', 'row-1');
    expect(() => open(key, sealed.subarray(0, 20), 'row-1')).toThrow(VaultCryptoError);
    expect(() => seal(new Uint8Array(16), 'secret', 'row-1')).toThrow(VaultCryptoError);
    expect(() => open(new Uint8Array(31), sealed, 'row-1')).toThrow(VaultCryptoError);
  });

  it('keeps the text out of the sealed bytes', () => {
    const sealed = seal(newDataKey(), 'hunter2-hunter2-hunter2', 'row-1');
    expect(Buffer.from(sealed).includes('hunter2')).toBe(false);
  });
});
