import { expect, test, type FrameLocator, type Locator, type Page } from '@playwright/test';
import {
  FixtureServer,
  launch,
  pressNative,
  shellState,
  untilPainted,
  waitForPage,
  type Browser,
} from './harness.ts';

const server = new FixtureServer();

test.beforeAll(async () => {
  await server.start();
});
test.afterAll(async () => {
  await server.stop();
});

/** The sign-in form of the fixtures, of their site or of another one. */
const signInAt = (origin = server.origin): string => `${origin}/sign-in.html`;

/** A site as the questions and lists name it: its host and port. */
const siteOf = (origin = server.origin): string => new URL(origin).host;

/** Another site on the same fixture server: localhost is another site than 127.0.0.1. */
const otherOrigin = (): string => server.origin.replace('127.0.0.1', 'localhost');

/**
 * Starts the browser with a key store, as a desktop with a keyring has; the test machine has
 * none, and without one the browser saves no password.
 */
function start(): Promise<Browser> {
  return launch([], {
    onMain: (main) =>
      main.evaluate(({ safeStorage }) => {
        (safeStorage as { getSelectedStorageBackend: () => string }).getSelectedStorageBackend =
          () => 'gnome_libsecret';
      }),
  });
}

/** Opens an address in the tab of a window, and returns its page once it painted. */
async function open(browser: Browser, address: string, shell = browser.shell): Promise<Page> {
  const field = shell.getByRole('textbox', { name: 'Address and search bar' });
  await field.fill(address);
  await field.press('Enter');
  const page = await waitForPage(browser, (url) => url === address);
  await untilPainted(browser, address);
  return page;
}

/** Signs in with a form as a person does: with clicks, typing and the button of the form. */
async function signIn(
  form: Page | FrameLocator,
  username: string,
  password: string,
): Promise<void> {
  await form.getByLabel('User name').click();
  await form.getByLabel('User name').fill(username);
  await form.getByLabel('Password').click();
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', { name: 'Sign in' }).click();
}

/** The pages of the overlays of the windows. */
function overlays(browser: Browser): Page[] {
  return browser.cdp
    .contexts()
    .flatMap((context) => context.pages())
    .filter((page) => !page.isClosed() && page.url().startsWith('app://overlay'));
}

/** Waits until the overlay of a window shows what a locator finds there, and returns it. */
async function inOverlay(browser: Browser, find: (overlay: Page) => Locator): Promise<Locator> {
  let found: Locator | undefined;
  await expect
    .poll(async () => {
      for (const overlay of overlays(browser)) {
        const candidate = find(overlay);
        if (await candidate.isVisible().catch(() => false)) found = candidate;
      }
      return found !== undefined;
    })
    .toBe(true);
  if (found === undefined) throw new Error('No overlay shows it');
  return found;
}

/**
 * Waits as long as a question to save a password or a list of saved accounts takes to show,
 * and counts those that the overlays of the windows show then.
 */
async function shownAfterAWhile(browser: Browser, role: 'dialog' | 'listbox'): Promise<number> {
  await new Promise((done) => setTimeout(done, 2000));
  const name = role === 'dialog' ? /the password for/ : /^Saved passwords for/;
  let shown = 0;
  for (const overlay of overlays(browser)) {
    for (const each of await overlay.getByRole(role, { name }).all()) {
      if (await each.isVisible().catch(() => false)) shown += 1;
    }
  }
  return shown;
}

/** The question to save, or to update, the password of a site. */
function saveQuestion(browser: Browser, origin = server.origin, update = false): Promise<Locator> {
  const title = `${update ? 'Update' : 'Save'} the password for ${siteOf(origin)}?`;
  return inOverlay(browser, (overlay) => overlay.getByRole('dialog', { name: title }));
}

/** The list of the saved accounts of a site below a field of its sign-in form. */
function accountList(browser: Browser, origin = server.origin): Promise<Locator> {
  const name = `Saved passwords for ${siteOf(origin)}`;
  return inOverlay(browser, (overlay) => overlay.getByRole('listbox', { name }));
}

/** Opens the settings in the tab of the first window. */
async function openSettings(browser: Browser): Promise<Page> {
  const field = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await field.fill('app://settings/');
  await field.press('Enter');
  return waitForPage(browser, (url) => url.startsWith('app://settings/'));
}

/**
 * Waits until the passwords of the settings list as many entries as the test saved, which the
 * vault writes a moment after the answer.
 */
async function expectSaved(settings: Page, count: number): Promise<void> {
  const rows = settings.getByRole('list', { name: 'Saved passwords' }).getByRole('listitem');
  await expect(async () => {
    await settings.reload();
    await expect(rows).toHaveCount(count, { timeout: 1000 });
  }).toPass();
}

/** Shows the saved password of an account in the settings, and expects it. */
async function expectPassword(settings: Page, entry: string, password: string): Promise<void> {
  await settings.getByRole('button', { name: `Show: ${entry}`, exact: true }).click();
  await expect(settings.getByText(password, { exact: true })).toBeVisible();
}

/** Saves a password with the question that a sign-in at a site brings. */
async function signInAndSave(
  browser: Browser,
  username: string,
  password: string,
  origin = server.origin,
): Promise<void> {
  const page = await open(browser, signInAt(origin));
  await signIn(page, username, password);
  await (await saveQuestion(browser, origin)).getByRole('button', { name: 'Save' }).click();
}

/** Opens a private window with its shortcut, and returns its shell. */
async function openPrivateWindow(browser: Browser): Promise<Page> {
  await pressNative(browser, 'N', ['primary', 'shift']);
  let found: Page | undefined;
  await expect
    .poll(async () => {
      const shells = browser.cdp
        .contexts()
        .flatMap((context) => context.pages())
        .filter((page) => !page.isClosed() && page.url().startsWith('app://shell'));
      for (const shell of shells) {
        if ((await shellState(shell).catch(() => undefined))?.private === true) found = shell;
      }
      return found !== undefined;
    })
    .toBe(true);
  if (found === undefined) throw new Error('No private window');
  return found;
}

test('asks to save the password of a sign-in, and fills it in on the next visit only when asked to', async () => {
  const browser = await start();
  try {
    let page = await open(browser, signInAt());
    await signIn(page, 'ana', 'first-secret');
    await expect(page).toHaveTitle('Fixture signed in');
    const question = await saveQuestion(browser);
    // The question shows the user name, which can change, but never the password.
    await expect(question.getByLabel('User name')).toHaveValue('ana');
    await expect(question.getByRole('img', { name: 'Hidden' })).toBeVisible();
    expect(await question.page().content()).not.toContain('first-secret');
    await question.getByRole('button', { name: 'Save' }).click();
    await expect(question).toBeHidden();

    const settings = await openSettings(browser);
    await expectSaved(settings, 1);
    await expectPassword(settings, `ana · ${siteOf()}`, 'first-secret');

    // The next visit fills in nothing by itself, and lists the account once the person clicks
    // into the form; the list names the account, not its password.
    page = await open(browser, signInAt());
    expect(await shownAfterAWhile(browser, 'listbox')).toBe(0);
    await expect(page.getByLabel('User name')).toHaveValue('');
    await expect(page.getByLabel('Password')).toHaveValue('');
    await page.getByLabel('User name').click();
    const list = await accountList(browser);
    await expect(list.getByRole('option')).toHaveText(['ana']);
    expect(await list.page().content()).not.toContain('first-secret');
    await list.getByRole('option', { name: 'ana' }).click();
    await expect(page.getByLabel('User name')).toHaveValue('ana');
    await expect(page.getByLabel('Password')).toHaveValue('first-secret');
    await expect(list).toBeHidden();

    // The Down arrow key opens the list with the keyboard, where Enter chooses the account.
    page = await open(browser, signInAt());
    await page.getByLabel('Password').click();
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await page.keyboard.press('ArrowDown');
    const option = (await accountList(browser)).getByRole('option', { name: 'ana' });
    await expect(option).toBeFocused();
    await option.page().keyboard.press('Enter');
    await expect(page.getByLabel('User name')).toHaveValue('ana');
    await expect(page.getByLabel('Password')).toHaveValue('first-secret');

    // The saved password typed again asks nothing; a new one asks to update the saved one.
    await page.getByLabel('Password').fill('first-secret');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveTitle('Fixture signed in');
    expect(await shownAfterAWhile(browser, 'dialog')).toBe(0);
    page = await open(browser, signInAt());
    await signIn(page, 'ana', 'second-secret');
    const update = await saveQuestion(browser, server.origin, true);
    await update.getByRole('button', { name: 'Update' }).click();
    const updated = await openSettings(browser);
    await expectSaved(updated, 1);
    await expectPassword(updated, `ana · ${siteOf()}`, 'second-secret');
  } finally {
    await browser.close();
  }
});

test('fills saved passwords in a private window, but neither asks nor saves there', async () => {
  const browser = await start();
  try {
    await signInAndSave(browser, 'ana', 'first-secret');
    await expectSaved(await openSettings(browser), 1);

    const shell = await openPrivateWindow(browser);
    let page = await open(browser, `${signInAt()}?private`, shell);
    await page.getByLabel('User name').click();
    await (await accountList(browser)).getByRole('option', { name: 'ana' }).click();
    await expect(page.getByLabel('Password')).toHaveValue('first-secret');

    // A sign-in with another password asks nothing in the private window.
    await page.getByLabel('Password').click();
    await page.getByLabel('Password').fill('private-secret');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveTitle('Fixture signed in');
    expect(await shownAfterAWhile(browser, 'dialog')).toBe(0);

    // The vault keeps the first password.
    page = await open(browser, `${signInAt()}?again`, shell);
    await page.getByLabel('User name').click();
    await (await accountList(browser)).getByRole('option', { name: 'ana' }).click();
    await expect(page.getByLabel('Password')).toHaveValue('first-secret');
  } finally {
    await browser.close();
  }
});

test('asks nothing once the setting to offer saving is off, and still fills saved passwords', async () => {
  const browser = await start();
  try {
    await signInAndSave(browser, 'ana', 'first-secret');
    const settings = await openSettings(browser);
    await expectSaved(settings, 1);
    const offer = settings.getByRole('switch', { name: 'Offer to save passwords' });
    await offer.click();
    await expect(offer).not.toBeChecked();

    // A new password would ask to update the saved one.
    let page = await open(browser, signInAt());
    await signIn(page, 'ana', 'second-secret');
    await expect(page).toHaveTitle('Fixture signed in');
    expect(await shownAfterAWhile(browser, 'dialog')).toBe(0);

    page = await open(browser, signInAt());
    await page.getByLabel('User name').click();
    await (await accountList(browser)).getByRole('option', { name: 'ana' }).click();
    await expect(page.getByLabel('Password')).toHaveValue('first-secret');
  } finally {
    await browser.close();
  }
});

test('fills saved passwords into a frame of the page’s own site, never into a frame of another site', async () => {
  const browser = await start();
  try {
    // Both sites have a saved password.
    await signInAndSave(browser, 'ana', 'own-secret');
    await signInAndSave(browser, 'bo', 'other-secret', otherOrigin());
    await expectSaved(await openSettings(browser), 2);

    const page = await open(browser, `${server.origin}/sign-in-frames.html`);
    const own = page.frameLocator('#same');
    const other = page.frameLocator('#other');
    await expect(other.getByLabel('User name')).toBeVisible();
    // The frame of the other site asks in vain, also for the password of its own site.
    await other.getByLabel('User name').click();
    await other.getByLabel('Password').click();
    expect(await shownAfterAWhile(browser, 'listbox')).toBe(0);

    // The frame of the page's site gets the accounts of its site, and the chosen one fills only
    // its form.
    await own.getByLabel('User name').click();
    const list = await accountList(browser);
    await expect(list.getByRole('option')).toHaveText(['ana']);
    await list.getByRole('option', { name: 'ana' }).click();
    await expect(own.getByLabel('User name')).toHaveValue('ana');
    await expect(own.getByLabel('Password')).toHaveValue('own-secret');
    await expect(other.getByLabel('User name')).toHaveValue('');
    await expect(other.getByLabel('Password')).toHaveValue('');
  } finally {
    await browser.close();
  }
});
