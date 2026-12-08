import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { launch, pressNative, shellState, waitForPage, type Browser } from './harness.ts';
import { MachinePolicies } from './machine-policies.ts';

const chromeFile = join(import.meta.dirname, 'fixtures', 'passwords-chrome.csv');
const firefoxFile = join(import.meta.dirname, 'fixtures', 'passwords-firefox.csv');

/** What the page says while no keyring protects the passwords. */
const noKeyring =
  'Astela does not save passwords here, because no keyring protects them. Make sure that GNOME Keyring or KDE Wallet runs and is unlocked, and restart Astela. On a desktop that Astela does not recognize, such as Sway or i3, start it with --password-store=gnome-libsecret, or with --password-store=kwallet6 or kwallet5 for KDE Wallet.';

/** What the page says while the key store does not open the key of the saved passwords. */
const unreadable =
  'The saved passwords cannot be opened now, because the key store of your system does not open their key. Unlock it or allow Astela to use it, and open this page again. If the key is lost, as after a move to another computer, clear them with Clear browsing data, All time and Saved passwords; then Astela saves passwords again.';

/** The backend of the key store that the browser reports; the test machine has none. */
type Keyring = 'gnome_libsecret' | 'basic_text';

/** How a test starts the browser. */
interface Start {
  /** The profile of an earlier start. */
  readonly profile?: string;
  /**
   * The computer whose keyring protects the data, `a` unless the test names another; the
   * keyring of another computer does not open it, as after a move of the profile.
   */
  readonly computer?: string;
  /**
   * Whether the keyring is one by name only, as on a desktop whose keyring does not answer:
   * Chromium then protects the data with its fixed key, as on the test machine.
   */
  readonly fixedKey?: boolean;
}

/**
 * Starts the browser with the key store that the test names, as a desktop with a keyring has.
 * The test machine has no keyring, so Chromium marks what it protects `v10`, for its fixed key;
 * the faked keyring marks it `v11` instead, as a keyring does, followed by the computer, and
 * opens only what it marked so.
 */
function start(keyring: Keyring, options: Start = {}): Promise<Browser> {
  const mark =
    keyring === 'basic_text' || options.fixedKey === true ? '' : `v11${options.computer ?? 'a'}`;
  return launch([], {
    ...(options.profile === undefined ? {} : { profile: options.profile }),
    onMain: (main) =>
      main.evaluate(
        ({ safeStorage }, [backend, keyringMark]) => {
          (safeStorage as { getSelectedStorageBackend: () => string }).getSelectedStorageBackend =
            () => backend;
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
        [keyring, mark] as const,
      ),
  });
}

/** Opens the settings page in the first window, or in the window of a shell. */
async function openSettings(
  browser: Browser,
  shell: Page = browser.shell,
  fragment = '',
): Promise<Page> {
  const address = shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill(`app://settings/${fragment}`);
  await address.press('Enter');
  return waitForPage(browser, (url) => url.startsWith(`app://settings/${fragment}`));
}

/** Lets the next open dialog of the browser pick a file. */
function pickFile(browser: Browser, path: string): Promise<void> {
  return browser.main.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] });
  }, path);
}

/** Lets the next save dialog of the browser pick a file, and counts how often it opens. */
function saveTo(browser: Browser, path: string): Promise<void> {
  return browser.main.evaluate(({ dialog }, file) => {
    Object.assign(globalThis, { saveDialogs: 0 });
    dialog.showSaveDialog = () => {
      (globalThis as { saveDialogs?: number }).saveDialogs =
        ((globalThis as { saveDialogs?: number }).saveDialogs ?? 0) + 1;
      return Promise.resolve({ canceled: false, filePath: file });
    };
  }, path);
}

/** The row of a saved password, by its button's name. */
function button(page: Page, action: string, entry: string): Locator {
  return page.getByRole('button', { name: `${action}: ${entry}`, exact: true });
}

/** The saved passwords in the list of the page. */
function rows(page: Page): Locator {
  return page.getByRole('list', { name: 'Saved passwords' }).getByRole('listitem');
}

/** The rows of the data key in the vault of a profile: none, or one. */
function storedKeys(profile: string): number {
  const path = join(profile, 'data', 'vault.db');
  if (!existsSync(path)) return 0;
  const vault = new DatabaseSync(path, { timeout: 5000 });
  try {
    return Number(vault.prepare('SELECT count(*) AS keys FROM vault_key').get()?.['keys']);
  } finally {
    vault.close();
  }
}

/**
 * Gives the vault of a profile its data key as Chromium protects it with its fixed key alone,
 * as a build without the check of the mark kept it where the keyring did not answer: the mark
 * `v10` in place of the mark of the faked keyring of computer `a`.
 */
function keyUnderFixedKey(profile: string): void {
  const vault = new DatabaseSync(join(profile, 'data', 'vault.db'), { timeout: 5000 });
  try {
    const wrapped = vault.prepare('SELECT wrapped FROM vault_key').get()?.['wrapped'];
    if (!(wrapped instanceof Uint8Array)) throw new Error('The vault has no key');
    vault
      .prepare('UPDATE vault_key SET wrapped = ?')
      .run(Buffer.concat([Buffer.from('v10'), wrapped.subarray('v11a'.length)]));
  } finally {
    vault.close();
  }
}

/** The text of the files of the vault on disk: the database and its write-ahead log. */
function vaultBytes(browser: Browser): Buffer {
  const base = join(browser.profile, 'data', 'vault.db');
  return Buffer.concat(
    [base, `${base}-wal`].filter((file) => existsSync(file)).map((file) => readFileSync(file)),
  );
}

test('imports the files of Chrome and Firefox, and lists, searches, shows, copies, edits and deletes passwords', async () => {
  const browser = await start('gnome_libsecret');
  try {
    const page = await openSettings(browser);
    await expect(page.getByRole('heading', { name: 'Passwords', exact: true })).toBeVisible();
    // The note claims no more than the key store gives.
    await expect(
      page.getByText(
        'Saved passwords are encrypted with a key that the key store of your system protects. This page gets a password only when you show or edit it.',
      ),
    ).toBeVisible();
    await expect(page.getByText('No saved passwords.')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Offer to save passwords' })).toBeChecked();

    // Chrome's file: two web logins, an Android app that is not a website, and a line without
    // a password.
    await pickFile(browser, chromeFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Imported:' })).toHaveText(
      'Imported: 2 new, 0 updated, 0 already saved. Skipped: 1 that are not websites, 1 that are incomplete, 0 whose website and user name come again later in the file.',
    );
    // Firefox's file: one login that Chrome's file has, which updates it, and one new one.
    await pickFile(browser, firefoxFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Imported:' })).toHaveText(
      'Imported: 1 new, 1 updated, 0 already saved. Skipped: 0 that are not websites, 0 that are incomplete, 0 whose website and user name come again later in the file.',
    );
    const list = page.getByRole('list', { name: 'Saved passwords' });
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await expect(list.getByRole('listitem')).toContainText([
      'example.com',
      'news.example',
      'shop.example:8080',
    ]);

    // The search finds by site and by user name.
    const search = page.getByRole('searchbox', { name: 'Search saved passwords' });
    await search.fill('shop');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await search.fill('eve');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('news.example');
    await search.fill('nothing like it');
    await expect(page.getByText('No saved password matches “nothing like it”.')).toBeVisible();
    await search.fill('');
    await expect(list.getByRole('listitem')).toHaveCount(3);

    // A password is shown on request, and the update of Firefox's file took the place of
    // Chrome's.
    await expect(page.getByText('firefox-pw-1')).toHaveCount(0);
    await button(page, 'Show', 'ana · example.com').click();
    await expect(page.getByText('firefox-pw-1')).toBeVisible();
    await button(page, 'Hide', 'ana · example.com').click();
    await expect(page.getByText('firefox-pw-1')).toHaveCount(0);

    // The page copies without holding the password; the clipboard of the browser has it.
    await button(page, 'Copy password', 'eve · news.example').click();
    await expect(page.getByText('Password copied.')).toBeVisible();
    await expect
      .poll(() => browser.main.evaluate(({ clipboard }) => clipboard.readText()))
      .toBe('firefox-pw-2');
    await button(page, 'Copy user name', 'eve · news.example').click();
    await expect
      .poll(() => browser.main.evaluate(({ clipboard }) => clipboard.readText()))
      .toBe('eve');

    // Editing changes the password and the note.
    await button(page, 'Edit', 'ana · example.com').click();
    const edit = page.getByRole('dialog', { name: 'Edit saved password' });
    await expect(edit.getByLabel('Password')).toHaveValue('firefox-pw-1');
    await expect(edit.getByLabel('Note')).toHaveValue('first note, with a comma');
    await edit.getByLabel('Password').fill('edited-pw');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    await button(page, 'Show', 'ana · example.com').click();
    await expect(page.getByText('edited-pw')).toBeVisible();

    // Nothing is in the files of the vault as plain text.
    const bytes = vaultBytes(browser);
    expect(bytes.length).toBeGreaterThan(0);
    for (const secret of [
      'chrome-pw-1',
      'firefox-pw-1',
      'firefox-pw-2',
      'edited-pw',
      'quote"d-pw-2',
      'first note',
      'example.com',
      'shop.example',
      'news.example',
    ]) {
      expect(bytes.includes(secret), secret).toBe(false);
    }

    // Deleting asks first.
    await button(page, 'Delete', 'bo · shop.example:8080').click();
    const question = page.getByRole('dialog');
    await expect(question).toContainText('Delete the saved password for bo · shop.example:8080?');
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await button(page, 'Delete', 'bo · shop.example:8080').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list).not.toContainText('shop.example');
  } finally {
    await browser.close();
  }
});

test('exports the passwords in the format of Chrome only after a warning, in a file that only the user reads', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'e2e-pw-export-'));
  const file = join(folder, 'passwords.csv');
  const browser = await start('gnome_libsecret');
  try {
    const page = await openSettings(browser);
    await expect(page.getByRole('button', { name: 'Export…' })).toBeDisabled();
    await pickFile(browser, chromeFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(rows(page)).toHaveCount(2);
    await saveTo(browser, file);
    await page.getByRole('button', { name: 'Export…' }).click();
    const warning = page.getByRole('dialog', { name: 'Export passwords as an unencrypted file?' });
    await expect(warning).toContainText('plain text');
    await warning.getByRole('button', { name: 'Cancel' }).click();
    expect(existsSync(file)).toBe(false);
    expect(
      await browser.main.evaluate(() => (globalThis as { saveDialogs?: number }).saveDialogs),
    ).toBe(0);
    await page.getByRole('button', { name: 'Export…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Export' }).click();
    await expect(page.getByText('Exported passwords: 2.')).toBeVisible();
    expect(readFileSync(file, 'utf8')).toBe(
      [
        'name,url,username,password,note',
        'example.com,https://example.com,ana,chrome-pw-1,"first note, with a comma"',
        'shop.example,http://shop.example:8080,bo,"quote""d-pw-2",',
        '',
      ].join('\r\n'),
    );
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
  } finally {
    await browser.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('says why passwords are not saved while the system has no key store, and writes no vault', async () => {
  test.skip(process.platform !== 'linux', 'Only Linux can be without a key store');
  const browser = await start('basic_text');
  try {
    const page = await openSettings(browser);
    await expect(page.getByRole('heading', { name: 'Passwords', exact: true })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'no keyring' })).toHaveText(noKeyring);
    await expect(page.getByRole('button', { name: 'Import…' })).toHaveCount(0);
    await expect(page.getByRole('searchbox', { name: 'Search saved passwords' })).toHaveCount(0);
    expect(existsSync(join(browser.profile, 'data', 'vault.db'))).toBe(false);
  } finally {
    await browser.close();
  }
});

test('keeps private windows from changing saved passwords', async () => {
  const browser = await start('gnome_libsecret');
  try {
    const regular = await openSettings(browser);
    await pickFile(browser, chromeFile);
    await regular.getByRole('button', { name: 'Import…' }).click();
    await expect(rows(regular)).toHaveCount(2);
    await pressNative(browser, 'N', ['primary', 'shift']);
    let privateShell: Page | undefined;
    await expect
      .poll(async () => {
        for (const context of browser.cdp.contexts()) {
          for (const candidate of context.pages()) {
            if (!candidate.url().startsWith('app://shell')) continue;
            if ((await shellState(candidate).catch(() => undefined))?.private === true) {
              privateShell = candidate;
            }
          }
        }
        return privateShell !== undefined;
      })
      .toBe(true);
    if (privateShell === undefined) throw new Error('No private window');
    // The window of the first settings page is another one, so this address names its own.
    const page = await openSettings(browser, privateShell, '#passwords');
    await expect(page.getByText('Private windows do not change saved passwords.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Import…' })).toBeDisabled();
    await expect(button(page, 'Edit', 'ana · example.com')).toBeDisabled();
    await expect(button(page, 'Delete', 'ana · example.com')).toBeDisabled();
    // The passwords can still be read there.
    await button(page, 'Show', 'ana · example.com').click();
    await expect(page.getByText('chrome-pw-1')).toBeVisible();
    // Clearing browsing data there keeps them as well, and says so.
    await page.getByRole('button', { name: 'Clear…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Clear browsing data' });
    await dialog.getByLabel('Time range').selectOption('all');
    await dialog.getByRole('checkbox', { name: 'Saved passwords' }).check();
    await dialog.getByRole('button', { name: 'Clear data' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'cleared' })).toHaveText(
      'The browsing data is cleared, but not the saved passwords: private windows do not change them. Open this page in a regular window to clear them.',
    );
    await regular.reload();
    await expect(rows(regular)).toHaveCount(2);
  } finally {
    await browser.close();
  }
});

test('turns the offer to save off and locks it with the policy PasswordManagerEnabled, and keeps the saved passwords listed', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  test.skip(process.platform !== 'linux', 'The policy file of the test is a Linux one');
  const policies = new MachinePolicies('e2e-pw-manager');
  const first = await start('gnome_libsecret');
  const profile = first.profile;
  try {
    const page = await openSettings(first);
    await pickFile(first, chromeFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(rows(page)).toHaveCount(2);
    await first.close({ keepProfile: true });
    policies.set({ PasswordManagerEnabled: false });
    const second = await start('gnome_libsecret', { profile });
    try {
      const again = await openSettings(second);
      const offer = again.getByRole('switch', { name: 'Offer to save passwords' });
      await expect(offer).not.toBeChecked();
      await expect(offer).toBeDisabled();
      // The saved passwords stay, can be shown and deleted, but no new ones come in.
      await expect(rows(again)).toHaveCount(2);
      await expect(
        again.getByText('Your organization does not allow new passwords, so none can be imported.'),
      ).toBeVisible();
      await expect(again.getByRole('button', { name: 'Import…' })).toBeDisabled();
      await button(again, 'Show', 'ana · example.com').click();
      await expect(again.getByText('chrome-pw-1')).toBeVisible();
    } finally {
      await second.close();
    }
  } finally {
    policies.remove();
    rmSync(profile, { recursive: true, force: true });
  }
});

test('clears the saved passwords with browsing data only when asked to', async () => {
  const browser = await start('gnome_libsecret');
  try {
    const page = await openSettings(browser);
    await pickFile(browser, chromeFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(rows(page)).toHaveCount(2);
    const clear = async (withPasswords: boolean, range = 'all'): Promise<void> => {
      await page.getByRole('button', { name: 'Clear…' }).click();
      const dialog = page.getByRole('dialog', { name: 'Clear browsing data' });
      await dialog.getByLabel('Time range').selectOption(range);
      const box = dialog.getByRole('checkbox', { name: 'Saved passwords' });
      await expect(box).not.toBeChecked();
      if (withPasswords) await box.check();
      await dialog.getByRole('button', { name: 'Clear data' }).click();
      await expect(page.getByText('The browsing data is cleared.')).toBeVisible();
    };
    await clear(false);
    await page.reload();
    await expect(rows(page)).toHaveCount(2);
    // The browser lets the page clear data once a second.
    await new Promise((done) => setTimeout(done, 1100));
    await clear(true);
    await page.reload();
    await expect(page.getByText('No saved passwords.')).toBeVisible();
    // What a file brings in counts as saved now, whatever times the file gives, so the last
    // hour covers the passwords of Firefox's file, which it says were saved years ago.
    await pickFile(browser, firefoxFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(rows(page)).toHaveCount(2);
    await new Promise((done) => setTimeout(done, 1100));
    await clear(true, 'hour');
    await page.reload();
    await expect(page.getByText('No saved passwords.')).toBeVisible();
  } finally {
    await browser.close();
  }
});

test('saves no passwords where a keyring answers by its name alone, and Chromium protects their key with its fixed key', async () => {
  test.skip(process.platform !== 'linux', 'Windows and macOS mark the key of the system v10');
  const browser = await start('gnome_libsecret', { fixedKey: true });
  try {
    const page = await openSettings(browser);
    await expect(page.getByText('No saved passwords.')).toBeVisible();
    await pickFile(browser, chromeFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'no keyring' })).toHaveText(noKeyring);
    expect(storedKeys(browser.profile)).toBe(0);
    await page.reload();
    await expect(page.getByText('No saved passwords.')).toBeVisible();
  } finally {
    await browser.close();
  }
});

test('opens no saved passwords whose stored key has the fixed key of Chromium alone, and says why, with a keyring and without', async () => {
  test.skip(process.platform !== 'linux', 'Windows and macOS mark the key of the system v10');
  const first = await start('gnome_libsecret');
  const profile = first.profile;
  try {
    const page = await openSettings(first);
    await pickFile(first, chromeFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(rows(page)).toHaveCount(2);
    await first.close({ keepProfile: true });
    keyUnderFixedKey(profile);
    const second = await start('gnome_libsecret', { profile, fixedKey: true });
    try {
      const again = await openSettings(second);
      await expect(again.getByRole('status').filter({ hasText: 'no keyring' })).toHaveText(
        noKeyring,
      );
      await expect(rows(again)).toHaveCount(0);
      await expect(again.getByRole('button', { name: 'Import…' })).toHaveCount(0);
    } finally {
      await second.close({ keepProfile: true });
    }
    // The keyring runs now, as the page asked. It does not open the key, as it does not open the
    // key of a profile from Windows or macOS, which has the same mark, so the page names the way
    // out; after it, a new key that the keyring protects takes the place of the old one.
    const third = await start('gnome_libsecret', { profile });
    try {
      const keyring = await openSettings(third);
      await expect(keyring.getByRole('status').filter({ hasText: 'cannot be opened' })).toHaveText(
        unreadable,
      );
      await keyring.getByRole('button', { name: 'Clear…' }).click();
      const dialog = keyring.getByRole('dialog', { name: 'Clear browsing data' });
      await dialog.getByLabel('Time range').selectOption('all');
      await dialog.getByRole('checkbox', { name: 'Saved passwords' }).check();
      await dialog.getByRole('button', { name: 'Clear data' }).click();
      await expect(keyring.getByRole('status').filter({ hasText: 'cleared' })).toHaveText(
        'The browsing data is cleared.',
      );
      await keyring.reload();
      await pickFile(third, firefoxFile);
      await keyring.getByRole('button', { name: 'Import…' }).click();
      await expect(rows(keyring)).toHaveCount(2);
    } finally {
      await third.close();
    }
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test('lets the saved passwords go when the key store no longer opens their key, and clears the other data all the same', async () => {
  const first = await start('gnome_libsecret');
  const profile = first.profile;
  try {
    const page = await openSettings(first);
    await pickFile(first, chromeFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(rows(page)).toHaveCount(2);
    await first.close({ keepProfile: true });
    // The profile moves to another computer, whose keyring does not open the key.
    const second = await start('gnome_libsecret', { profile, computer: 'b' });
    try {
      const moved = await openSettings(second);
      await expect(moved.getByRole('status').filter({ hasText: 'cannot be opened' })).toHaveText(
        unreadable,
      );
      const cookies = (): Promise<number> =>
        second.main.evaluate(async ({ session }) => {
          return (await session.fromPartition('persist:default').cookies.get({})).length;
        });
      await second.main.evaluate(({ session }) =>
        session.fromPartition('persist:default').cookies.set({
          url: 'https://example.com/',
          name: 'signed-in',
          value: 'yes',
          expirationDate: Math.floor(Date.now() / 1000) + 3600,
        }),
      );
      expect(await cookies()).toBe(1);
      const clear = async (range: string): Promise<void> => {
        await moved.getByRole('button', { name: 'Clear…' }).click();
        const dialog = moved.getByRole('dialog', { name: 'Clear browsing data' });
        await dialog.getByLabel('Time range').selectOption(range);
        await dialog.getByRole('checkbox', { name: 'Saved passwords' }).check();
        await dialog.getByRole('button', { name: 'Clear data' }).click();
      };
      // A time range needs the passwords opened, so they stay, but the cookies go.
      await clear('hour');
      await expect(moved.getByRole('alert').filter({ hasText: 'cleared' })).toHaveText(
        'The browsing data is cleared, but not the saved passwords: a time range needs the key store of your system, which does not open them now. Unlock it and try again, or choose All time, which clears all saved passwords without it.',
      );
      expect(await cookies()).toBe(0);
      // All time clears them without the key store, and then a new key protects new passwords.
      await new Promise((done) => setTimeout(done, 1100));
      await clear('all');
      await expect(moved.getByRole('status').filter({ hasText: 'cleared' })).toHaveText(
        'The browsing data is cleared.',
      );
      await moved.reload();
      await expect(moved.getByText('No saved passwords.')).toBeVisible();
      await pickFile(second, firefoxFile);
      await moved.getByRole('button', { name: 'Import…' }).click();
      await expect(rows(moved)).toHaveCount(2);
      await button(moved, 'Show', 'ana · example.com').click();
      await expect(moved.getByText('firefox-pw-1')).toBeVisible();
    } finally {
      await second.close();
    }
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test('says in the dialog or on the page why an edit, an import or an export did not work', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'e2e-pw-failures-'));
  const browser = await start('gnome_libsecret');
  try {
    const page = await openSettings(browser);
    const tooLarge = page.getByRole('alert').filter({ hasText: 'too large' });
    const said =
      'This file is too large. Astela imports at most 20,000 passwords and 8 MB from one file; split it and import the parts one after the other.';
    // More passwords than one file may bring.
    const many = join(folder, 'many.csv');
    writeFileSync(
      many,
      [
        'url,username,password',
        ...Array.from({ length: 20_001 }, (_, i) => `https://many.example,user${i},pw`),
      ].join('\n'),
    );
    await pickFile(browser, many);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(tooLarge).toHaveText(said);

    // A site and user name that come twice: the later line counts, and the page says so.
    const twice = join(folder, 'twice.csv');
    writeFileSync(
      twice,
      'url,username,password\nhttps://twice.example,ana,first\nhttps://twice.example,ana,second\n',
    );
    const imported = page.getByRole('status').filter({ hasText: 'Imported:' });
    await pickFile(browser, twice);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(imported).toHaveText(
      'Imported: 1 new, 0 updated, 0 already saved. Skipped: 0 that are not websites, 0 that are incomplete, 1 whose website and user name come again later in the file.',
    );
    // The browser takes two imports a second.
    await new Promise((done) => setTimeout(done, 1100));
    await pickFile(browser, twice);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(imported).toHaveText(
      'Imported: 0 new, 0 updated, 1 already saved. Skipped: 0 that are not websites, 0 that are incomplete, 1 whose website and user name come again later in the file.',
    );
    await button(page, 'Show', 'ana · twice.example').click();
    await expect(page.getByText('second', { exact: true })).toBeVisible();

    // A file with more bytes than an import takes.
    const big = join(folder, 'big.csv');
    writeFileSync(
      big,
      `url,username,password,note\nhttps://big.example,ana,pw,${'x'.repeat(8_400_000)}\n`,
    );
    await new Promise((done) => setTimeout(done, 1100));
    await pickFile(browser, big);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(tooLarge).toHaveText(said);

    // The dialog of an edit says why it cannot save, and stays open.
    await button(page, 'Edit', 'ana · twice.example').click();
    const edit = page.getByRole('dialog', { name: 'Edit saved password' });
    await edit.getByLabel('Website').fill('not a web address');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit.getByRole('alert')).toHaveText(
      'The website must be a web address, and a password is needed.',
    );
    await edit.getByLabel('Website').fill('https://twice.example');
    await edit.getByLabel('Note').fill('x'.repeat(8193));
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit.getByRole('alert')).toHaveText(
      'This is too long. The website can have up to 2,048 characters, the user name up to 1,024, the password up to 1,024 and the note up to 8,192.',
    );
    await edit.getByRole('button', { name: 'Cancel' }).click();
    await expect(edit).toBeHidden();

    // An export that fails says so, and leaves no file with the passwords behind.
    const exports = join(folder, 'exports');
    mkdirSync(join(exports, 'taken'), { recursive: true });
    await saveTo(browser, join(exports, 'taken'));
    await page.getByRole('button', { name: 'Export…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Export' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'did not work' })).toHaveText(
      'That did not work. Try again.',
    );
    expect(readdirSync(exports)).toEqual(['taken']);
    expect(readdirSync(join(exports, 'taken'))).toEqual([]);
  } finally {
    await browser.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('takes a copied password off the clipboard when the browser quits within the minute', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'e2e-pw-clipboard-'));
  const cleared = join(folder, 'cleared');
  try {
    const browser = await start('gnome_libsecret');
    try {
      const page = await openSettings(browser);
      await pickFile(browser, chromeFile);
      await page.getByRole('button', { name: 'Import…' }).click();
      await button(page, 'Copy password', 'ana · example.com').click();
      await expect
        .poll(() => browser.main.evaluate(({ clipboard }) => clipboard.readText()))
        .toBe('chrome-pw-1');
      // The system takes the clipboard away with a browser that quits, so the browser notes in
      // a file when it clears the clipboard.
      await browser.main.evaluate(({ clipboard }, file) => {
        const fs = process.getBuiltinModule('node:fs');
        const clear = clipboard.clear.bind(clipboard);
        clipboard.clear = () => {
          fs.writeFileSync(file, 'cleared');
          clear();
        };
      }, cleared);
    } finally {
      await browser.close();
    }
    expect(existsSync(cleared)).toBe(true);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
