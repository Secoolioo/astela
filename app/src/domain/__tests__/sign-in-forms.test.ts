import { describe, expect, it } from 'vitest';
import {
  accountListBounds,
  accountsFor,
  maxAccounts,
  saveDecision,
  signInOrigin,
  type SavedLogin,
  type SentLogin,
} from '../passwords/sign-in-forms.ts';

const site = 'https://example.com';

/** A saved password of the site. */
function saved(id: string, username: string, password: string, lastUsed = 0): SavedLogin {
  return { id, origin: site, username, password, lastUsed };
}

describe('signInOrigin', () => {
  it('gives a top frame and frames of its own origin their origin', () => {
    expect(signInOrigin([site])).toBe(site);
    expect(signInOrigin([site, site, site])).toBe(site);
    expect(signInOrigin(['http://127.0.0.1:8080'])).toBe('http://127.0.0.1:8080');
  });

  it('gives a frame of another origin than a frame around it nothing, either way round', () => {
    // A frame of another site in the page of the saved one, and the saved site in a frame of
    // another page.
    expect(signInOrigin(['https://other.example', site])).toBeUndefined();
    expect(signInOrigin([site, 'https://other.example'])).toBeUndefined();
    expect(signInOrigin([site, site, 'https://other.example'])).toBeUndefined();
    // Another subdomain is another origin.
    expect(signInOrigin(['https://login.example.com', site])).toBeUndefined();
  });

  it('keeps http and https apart, and gives other schemes and opaque origins nothing', () => {
    expect(signInOrigin(['http://example.com', site])).toBeUndefined();
    expect(signInOrigin(['null'])).toBeUndefined();
    expect(signInOrigin(['file://'])).toBeUndefined();
    expect(signInOrigin(['app://settings'])).toBeUndefined();
    expect(signInOrigin([])).toBeUndefined();
  });
});

describe('accountsFor', () => {
  it('offers only the accounts of the origin, the one used last first, then by user name', () => {
    const entries = [
      saved('a', 'bo', 'x', 10),
      { ...saved('b', 'ana', 'y', 0), origin: 'http://example.com' },
      saved('c', 'cy', 'z', 30),
      saved('d', 'al', 'w', 10),
      { ...saved('e', 'eve', 'v', 50), origin: 'https://other.example' },
    ];
    expect(accountsFor(entries, site).map((entry) => entry.id)).toEqual(['c', 'd', 'a']);
    expect(accountsFor(entries, 'http://example.com').map((entry) => entry.id)).toEqual(['b']);
    expect(accountsFor(entries, 'https://none.example')).toEqual([]);
  });

  it(`offers at most ${String(maxAccounts)} accounts`, () => {
    const many = Array.from({ length: maxAccounts + 5 }, (_, index) =>
      saved(String(index), `user${String(index)}`, 'pw', index),
    );
    const offered = accountsFor(many, site);
    expect(offered).toHaveLength(maxAccounts);
    expect(offered[0]?.id).toBe(String(maxAccounts + 4));
  });
});

/** What a sign-in form of a site sent. */
function sent(username: string, password: string, origin = site): SentLogin {
  return { origin, username, password };
}

describe('saveDecision', () => {
  const ask = { privateWindow: false, offer: true, allowed: true };
  const entries = [saved('ana-id', 'ana', 'old-pw'), saved('bo-id', 'bo', 'bo-pw')];

  it('offers to save a password of a new user name or of a site without saved passwords', () => {
    expect(saveDecision(entries, sent('cy', 'new-pw'), ask)).toEqual({ kind: 'save' });
    expect(saveDecision([], sent('', 'pw'), ask)).toEqual({ kind: 'save' });
    // The same user name of another origin is another account.
    expect(saveDecision(entries, sent('ana', 'old-pw', 'http://example.com'), ask)).toEqual({
      kind: 'save',
    });
  });

  it('offers to update the saved password of the user name when the form sent another one', () => {
    expect(saveDecision(entries, sent('ana', 'new-pw'), ask)).toEqual({
      kind: 'update',
      id: 'ana-id',
    });
  });

  it('only counts a password that the vault holds already as used, even without asking', () => {
    expect(saveDecision(entries, sent('bo', 'bo-pw'), ask)).toEqual({ kind: 'used', id: 'bo-id' });
    expect(saveDecision(entries, sent('bo', 'bo-pw'), { ...ask, offer: false })).toEqual({
      kind: 'used',
      id: 'bo-id',
    });
    expect(saveDecision(entries, sent('bo', 'bo-pw'), { ...ask, allowed: false })).toEqual({
      kind: 'used',
      id: 'bo-id',
    });
  });

  it('counts a password sent without a user name as used for the account that has it', () => {
    // A form with a password field alone, such as the second page of a sign-in or a question
    // for the password again, asks nothing for a password that the vault holds for the site.
    const both = [saved('ana-id', 'ana', 'pw', 10), saved('bo-id', 'bo', 'pw', 30)];
    expect(saveDecision(entries, sent('', 'bo-pw'), ask)).toEqual({ kind: 'used', id: 'bo-id' });
    expect(saveDecision(entries, sent('', 'bo-pw'), { ...ask, offer: false })).toEqual({
      kind: 'used',
      id: 'bo-id',
    });
    // Of several accounts with that password, the one used last counts.
    expect(saveDecision(both, sent('', 'pw'), ask)).toEqual({ kind: 'used', id: 'bo-id' });
    // An account with that password of another origin is another site's.
    expect(saveDecision(entries, sent('', 'bo-pw', 'http://example.com'), ask)).toEqual({
      kind: 'save',
    });
  });

  it('still offers to save a password sent without a user name that the site has not saved', () => {
    expect(saveDecision(entries, sent('', 'new-pw'), ask)).toEqual({ kind: 'save' });
    // A saved account without a user name gets the new password.
    const nameless = [...entries, saved('none-id', '', 'old-pw')];
    expect(saveDecision(nameless, sent('', 'new-pw'), ask)).toEqual({
      kind: 'update',
      id: 'none-id',
    });
  });

  it('asks nothing in a private window, which never writes, nor for an empty password', () => {
    for (const login of [sent('cy', 'new-pw'), sent('ana', 'new-pw'), sent('bo', 'bo-pw')]) {
      expect(saveDecision(entries, login, { ...ask, privateWindow: true })).toEqual({
        kind: 'none',
      });
    }
    expect(saveDecision(entries, sent('cy', ''), ask)).toEqual({ kind: 'none' });
  });

  it('asks nothing while the setting is off or an organization forbids new passwords', () => {
    for (const state of [
      { ...ask, offer: false },
      { ...ask, allowed: false },
    ]) {
      expect(saveDecision(entries, sent('cy', 'new-pw'), state)).toEqual({ kind: 'none' });
      expect(saveDecision(entries, sent('ana', 'new-pw'), state)).toEqual({ kind: 'none' });
    }
  });
});

describe('accountListBounds', () => {
  const page = { x: 0, y: 100, width: 1000, height: 600 };

  it('puts the list below the field, with room for its shadow', () => {
    const field = { x: 200, y: 50, width: 300, height: 30 };
    expect(accountListBounds(field, page, 1, 2, 40)).toEqual({
      x: 176,
      y: 180,
      width: 348,
      height: 2 * 40 + 2 + 32,
    });
  });

  it('follows the zoom of the page and keeps the list between its narrowest and widest', () => {
    const field = { x: 100, y: 20, width: 100, height: 20 };
    expect(accountListBounds(field, page, 2, 1, 40)).toEqual({
      x: 176,
      y: 180,
      width: 288,
      height: 74,
    });
    const wide = { x: 0, y: 0, width: 900, height: 20 };
    expect(accountListBounds(wide, page, 1, 1, 40).width).toBe(528);
  });

  it('shows at most eight rows, and the rest scrolls', () => {
    const field = { x: 0, y: 0, width: 300, height: 20 };
    expect(accountListBounds(field, page, 1, 30, 40).height).toBe(8 * 40 + 2 + 32);
  });

  it('keeps the list inside the page, wherever the frame says that its field is', () => {
    for (const field of [
      { x: -5000, y: -5000, width: 300, height: 20 },
      { x: 5000, y: 5000, width: 300, height: 20 },
      { x: 990, y: 590, width: 300, height: 20 },
    ]) {
      const bounds = accountListBounds(field, page, 1, 3, 40);
      expect(bounds.x).toBeGreaterThanOrEqual(page.x);
      expect(bounds.y).toBeGreaterThanOrEqual(page.y);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.x + page.width);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.y + page.height);
    }
    // A page smaller than the list keeps it within its own size.
    const small = { x: 10, y: 10, width: 100, height: 50 };
    expect(accountListBounds({ x: 0, y: 0, width: 50, height: 10 }, small, 1, 3, 40)).toEqual({
      x: 10,
      y: 10,
      width: 100,
      height: 50,
    });
  });
});
