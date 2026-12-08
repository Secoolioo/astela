import { expect, test, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, pressNative, shellState, waitForPage, type Browser } from './harness.ts';
import { MachinePolicies } from './machine-policies.ts';

const chromeFile = join(import.meta.dirname, 'fixtures', 'passwords-chrome.csv');
const firefoxFile = join(import.meta.dirname, 'fixtures', 'passwords-firefox.csv');

/** The backend of the key store that the browser reports; the test machine has none. */
type Keyring = 'gnome_libsecret' | 'basic_text';

/** Starts the browser with the key store that the test names, as a desktop with a keyring has. */
function start(keyring: Keyring, profile?: string): Promise<Browser> {
  return launch([], {
    ...(profile === undefined ? {} : { profile }),
    onMain: (main) =>
      main.evaluate(({ safeStorage }, backend) => {
        (safeStorage as { getSelectedStorageBackend: () => string }).getSelectedStorageBackend =
          () => backend;
      }, keyring),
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
    await expect(page.getByText('No saved passwords.')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Offer to save passwords' })).toBeChecked();

    // Chrome's file: two web logins, an Android app that is not a website, and a line without
    // a password.
    await pickFile(browser, chromeFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Imported:' })).toHaveText(
      'Imported: 2 new, 0 updated, 0 already saved. Skipped: 1 that are not websites, 1 that are incomplete.',
    );
    // Firefox's file: one login that Chrome's file has, which updates it, and one new one.
    await pickFile(browser, firefoxFile);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Imported:' })).toHaveText(
      'Imported: 1 new, 1 updated, 0 already saved. Skipped: 0 that are not websites, 0 that are incomplete.',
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
  const browser = await start('basic_text');
  try {
    const page = await openSettings(browser);
    await expect(page.getByRole('heading', { name: 'Passwords', exact: true })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'no keyring' })).toContainText(
      'Astela does not save passwords here, because this computer has no keyring that could protect them. Unlock the keyring of your desktop, or install one such as GNOME Keyring or KDE Wallet, and restart Astela.',
    );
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
    const second = await start('gnome_libsecret', profile);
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
    const clear = async (withPasswords: boolean): Promise<void> => {
      await page.getByRole('button', { name: 'Clear…' }).click();
      const dialog = page.getByRole('dialog', { name: 'Clear browsing data' });
      await dialog.getByLabel('Time range').selectOption('all');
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
  } finally {
    await browser.close();
  }
});
