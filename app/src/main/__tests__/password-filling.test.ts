import type { WebContents, WebFrameMain } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { SavedLogin } from '../../domain/passwords/sign-in-forms.ts';
import type { PasswordFillingOptions } from '../password-filling.ts';
import type { PasswordFieldReport } from '../web-frames.ts';

/** The vault, whose reads the tests count, and how often it wrote. */
const vault = vi.hoisted(() => ({
  entries: [] as SavedLogin[],
  lookups: 0,
  failing: false,
  writes: 0,
}));

/** What the overlay of the window shows. */
const shown = vi.hoisted(() => ({ content: null as { readonly kind: string } | null }));

vi.mock('electron', () => ({ ipcMain: { on: () => undefined, handle: () => undefined } }));

vi.mock('../password-vault.ts', () => ({
  passwordVault: () =>
    Promise.resolve({
      keyStorePresent: () => true,
      lookup: (origin: string) => {
        vault.lookups += 1;
        if (vault.failing) return Promise.reject(new Error('The keyring is locked'));
        return Promise.resolve(vault.entries.filter((entry) => entry.origin === origin));
      },
    }),
  vaultWrites: () => vault.writes,
}));

vi.mock('../overlays.ts', () => {
  const overlay = {
    get content() {
      return shown.content;
    },
    contents: { focus: () => undefined, isFocused: () => false, on: () => undefined },
    open: (content: { readonly kind: string }) => (shown.content = content),
    update: (content: { readonly kind: string }) => (shown.content = content),
    close: () => (shown.content = null),
  };
  return {
    overlayOf: () => overlay,
    existingOverlay: () => overlay,
    overlayBySender: () => overlay,
    windowOfOverlay: () => undefined,
    track: () => undefined,
    questionKeys: {},
  };
});

const { passwordFilling } = await import('../password-filling.ts');

const site = 'https://example.com';

/** A saved password of a site. */
function saved(id: string, username: string, origin = site): SavedLogin {
  return { id, origin, username, password: `${id}-secret`, lastUsed: 0 };
}

/** A top frame of a page of a site. */
function frameOf(origin: string): WebFrameMain {
  return {
    origin,
    parent: null,
    detached: false,
    frameToken: origin,
    isDestroyed: () => false,
  } as unknown as WebFrameMain;
}

/** A field of a sign-in form that a click asked for the saved accounts. */
const clicked: PasswordFieldReport = { x: 10, y: 10, width: 200, height: 30, keyboard: false };

/** Lets the reads of the vault and what they show settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

/** The filling code of a browser with one window, whose tab shows a page. */
function setup(): { filling: ReturnType<typeof passwordFilling>; page: WebContents } {
  const page = {
    isDestroyed: () => false,
    getZoomFactor: () => 1,
    on: () => undefined,
  } as unknown as WebContents;
  const window = {
    window: {
      isDestroyed: () => false,
      contentView: {
        children: [
          { webContents: page, getBounds: () => ({ x: 0, y: 80, width: 800, height: 600 }) },
        ],
      },
    },
    activeTabContents: page,
    isPrivate: false,
  };
  const options = {
    windows: { forTab: () => window, all: [window] },
    overlay: {},
    router: { handle: () => undefined },
    settings: { get: (setting: { readonly default: unknown }) => setting.default },
    data: {},
    logger: { warn: () => undefined },
  } as unknown as PasswordFillingOptions;
  return { filling: passwordFilling(options), page };
}

describe('passwordFilling', () => {
  it('reads the vault once for the fields of a site, until the vault writes', async () => {
    vault.entries = [saved('ana', 'ana'), saved('bo', 'bo', 'https://other.example')];
    vault.lookups = 0;
    const { filling, page } = setup();
    const frame = frameOf(site);
    // A held key or quick clicks report the field again and again, also while the vault reads.
    for (let i = 0; i < 5; i += 1) filling.field(page, frame, clicked);
    await settle();
    expect(shown.content).toMatchObject({ kind: 'passwordAccounts', accounts: ['ana'] });
    filling.field(page, frame, clicked);
    await settle();
    expect(vault.lookups).toBe(1);
    // Another site is read once for itself.
    filling.field(page, frameOf('https://other.example'), clicked);
    filling.field(page, frameOf('https://other.example'), clicked);
    await settle();
    expect(shown.content).toMatchObject({ kind: 'passwordAccounts', accounts: ['bo'] });
    expect(vault.lookups).toBe(2);
    // Once the vault wrote, as after a fill or a change in the settings, its accounts are read
    // again, once.
    vault.entries = [saved('ana', 'ana'), saved('cy', 'cy')];
    vault.writes += 1;
    filling.field(page, frame, clicked);
    filling.field(page, frame, clicked);
    await settle();
    expect(shown.content).toMatchObject({ kind: 'passwordAccounts', accounts: ['ana', 'cy'] });
    expect(vault.lookups).toBe(3);
  });

  it('reads a vault that could not be read again for the next field', async () => {
    vault.entries = [saved('ana', 'ana')];
    vault.lookups = 0;
    vault.failing = true;
    shown.content = null;
    const { filling, page } = setup();
    const frame = frameOf(site);
    filling.field(page, frame, clicked);
    await settle();
    expect(shown.content).toBeNull();
    vault.failing = false;
    filling.field(page, frame, clicked);
    await settle();
    expect(shown.content).toMatchObject({ kind: 'passwordAccounts', accounts: ['ana'] });
    expect(vault.lookups).toBe(2);
  });
});
