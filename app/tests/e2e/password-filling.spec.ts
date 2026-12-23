import { expect, test, type FrameLocator, type Locator, type Page } from '@playwright/test';
import {
  FixtureServer,
  focusPage,
  launch,
  pressNative,
  shellState,
  untilPainted,
  waitForPage,
  type Browser,
} from './harness.ts';
import { fakeKeyring } from './keyring.ts';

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
  return launch([], { onMain: (main) => fakeKeyring(main, 'gnome_libsecret', 'v11a') });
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

/** Waits a moment longer than the list of saved accounts takes before it takes a choice. */
function afterAMoment(): Promise<void> {
  return new Promise((done) => setTimeout(done, 1000));
}

/**
 * Everything that the page of an overlay holds: the content that the browser process sent it,
 * the values of its fields, and its document with the open shadow roots in which it shows the
 * content, which `content()` alone leaves out.
 */
async function heldByOverlay(overlay: Page): Promise<string> {
  const data = await overlay.evaluate(() => {
    const page = document.querySelector('overlay-page');
    const fields = [...(page?.shadowRoot?.querySelectorAll('input') ?? [])];
    return JSON.stringify({
      content: (page as { content?: unknown } | null)?.content ?? null,
      fields: fields.map((field) => field.value),
    });
  });
  return `${data}\n${await overlay.content({ includeShadow: true })}`;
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

/**
 * The list of the saved accounts of a site below a field of its sign-in form, once it takes a
 * choice, a moment after it showed.
 */
async function accountList(browser: Browser, origin = server.origin): Promise<Locator> {
  const name = `Saved passwords for ${siteOf(origin)}`;
  const list = await inOverlay(browser, (overlay) => overlay.getByRole('listbox', { name }));
  await expect(list.getByRole('option').first()).toBeEnabled();
  return list;
}

/**
 * Lists the saved accounts for the password field of the sign-in form with the keyboard, lets
 * the page make a change while the list has the focus and takes a choice, and chooses the first
 * account.
 */
async function chooseAfter(
  browser: Browser,
  page: Page,
  change: () => Promise<void>,
): Promise<void> {
  await page.getByLabel('Password').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowDown');
  const list = await accountList(browser);
  await afterAMoment();
  await change();
  await list.page().keyboard.press('ArrowDown');
  await list.page().keyboard.press('Enter');
  await expect(list).toBeHidden();
  await afterAMoment();
}

/** Counts from now on the fields that ask the browser process for the saved accounts. */
async function countFieldReports(browser: Browser): Promise<void> {
  await browser.main.evaluate(({ ipcMain }) => {
    const counter = globalThis as { fieldReports?: number };
    counter.fieldReports = 0;
    ipcMain.on('passwords.field', (_event, field: unknown) => {
      if (field !== null) counter.fieldReports = (counter.fieldReports ?? 0) + 1;
    });
  });
}

/** How many fields asked for the saved accounts since the count started. */
function fieldReports(browser: Browser): Promise<number> {
  return browser.main.evaluate(() => (globalThis as { fieldReports?: number }).fieldReports ?? 0);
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
    // The question shows the user name, which can change, but the overlay never gets the
    // password.
    await expect(question.getByLabel('User name')).toHaveValue('ana');
    await expect(question.getByRole('img', { name: 'Hidden' })).toBeVisible();
    const asking = await heldByOverlay(question.page());
    expect(asking).toContain('ana');
    expect(asking).not.toContain('first-secret');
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
    const listing = await heldByOverlay(list.page());
    expect(listing).toContain('ana');
    expect(listing).not.toContain('first-secret');
    await list.getByRole('option', { name: 'ana' }).click();
    await expect(page.getByLabel('User name')).toHaveValue('ana');
    await expect(page.getByLabel('Password')).toHaveValue('first-secret');
    await expect(list).toBeHidden();

    // The Down arrow key opens the list with the keyboard, on no account yet: the next Down
    // goes to the first, and Enter chooses it, while Space, which scrolls pages, does not.
    page = await open(browser, signInAt());
    await page.getByLabel('Password').click();
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await page.keyboard.press('ArrowDown');
    const keyboardList = await accountList(browser);
    await expect(keyboardList).toBeFocused();
    const option = keyboardList.getByRole('option', { name: 'ana' });
    await expect(option).toHaveAttribute('aria-selected', 'false');
    await keyboardList.page().keyboard.press('ArrowDown');
    await expect(option).toBeFocused();
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await keyboardList.page().keyboard.press(' ');
    await afterAMoment();
    await expect(page.getByLabel('Password')).toHaveValue('');
    await keyboardList.page().keyboard.press('Enter');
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

test('takes no choice from the list of saved accounts in the moment after it shows', async () => {
  const browser = await start();
  try {
    await signInAndSave(browser, 'ana', 'first-secret');
    const page = await open(browser, signInAt());
    // A click that comes as the list shows, such as the second click of a double click on the
    // page, lands on its first account at once.
    const [overlay] = overlays(browser);
    if (overlay === undefined) throw new Error('No overlay');
    await overlay.evaluate(() => {
      const root = document.querySelector('overlay-page')?.shadowRoot;
      (window as { early?: Promise<string | null> }).early = new Promise((done) => {
        const observer = new MutationObserver(() => {
          const option = root?.querySelector<HTMLElement>('.accounts [role="option"]');
          if (option === null || option === undefined) return;
          observer.disconnect();
          option.click();
          done(option.getAttribute('aria-disabled'));
        });
        if (root !== null && root !== undefined) {
          observer.observe(root, { childList: true, subtree: true });
        }
      });
    });
    await page.getByLabel('User name').click();
    const disabled = await overlay.evaluate(
      () => (window as { early?: Promise<string | null> }).early,
    );
    await afterAMoment();
    await expect(page.getByLabel('Password')).toHaveValue('');
    expect(disabled).toBe('true');
    // A moment later, the click chooses the account.
    await (await accountList(browser)).getByRole('option', { name: 'ana' }).click();
    await expect(page.getByLabel('User name')).toHaveValue('ana');
    await expect(page.getByLabel('Password')).toHaveValue('first-secret');
  } finally {
    await browser.close();
  }
});

test('lists the saved accounts for no field that the page hides, makes transparent or covers', async () => {
  const browser = await start();
  try {
    await signInAndSave(browser, 'ana', 'first-secret');
    const page = await open(browser, `${server.origin}/sign-in-hidden.html`);
    // The page gave the focus to a password field of a pixel that nobody sees, and Down, as for
    // scrolling, lists nothing there.
    await focusPage(browser, page);
    await expect(page.getByLabel('Invisible password')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    expect(await shownAfterAWhile(browser, 'listbox')).toBe(0);
    // A click on the button Next lands in the transparent password field over it.
    const next = await page.getByRole('button', { name: 'Next' }).boundingBox();
    if (next === null) throw new Error('The button Next does not show');
    await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2);
    await expect(page.getByLabel('Transparent password')).toBeFocused();
    expect(await shownAfterAWhile(browser, 'listbox')).toBe(0);
    // A field under something else that the page gives the focus gets no list for Down either.
    await page.getByLabel('Covered password').focus();
    await page.keyboard.press('ArrowDown');
    expect(await shownAfterAWhile(browser, 'listbox')).toBe(0);
    // The form that shows lists the account.
    await page.getByLabel('User name', { exact: true }).click();
    await expect((await accountList(browser)).getByRole('option')).toHaveText(['ana']);
  } finally {
    await browser.close();
  }
});

test('fills nothing into a field that the page hid or took the focus from after the list showed', async () => {
  const browser = await start();
  try {
    await signInAndSave(browser, 'ana', 'first-secret');
    const page = await open(browser, signInAt());
    const username = page.getByLabel('User name');
    const password = page.getByLabel('Password');
    // The page makes the field transparent while the list has the focus.
    await chooseAfter(browser, page, async () => {
      await password.evaluate((field) => (field.style.opacity = '0'));
    });
    await expect(username).toHaveValue('');
    await expect(password).toHaveValue('');
    // The page covers the field, which the Down arrow key opened the list for.
    await password.evaluate((field) => (field.style.opacity = ''));
    await chooseAfter(browser, page, async () => {
      await password.evaluate((field) => {
        const { left, top, width, height } = field.getBoundingClientRect();
        const cover = document.createElement('div');
        cover.id = 'cover';
        cover.style.cssText = `position: fixed; left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px; background: white`;
        document.body.append(cover);
      });
    });
    await expect(username).toHaveValue('');
    await expect(password).toHaveValue('');
    // The page gives the focus to its button.
    await page.evaluate(() => document.getElementById('cover')?.remove());
    await chooseAfter(browser, page, async () => {
      await page.getByRole('button', { name: 'Sign in' }).evaluate((button) => button.focus());
    });
    await expect(username).toHaveValue('');
    await expect(password).toHaveValue('');
    // The field that still shows and has the focus gets the account.
    await chooseAfter(browser, page, () => Promise.resolve());
    await expect(username).toHaveValue('ana');
    await expect(password).toHaveValue('first-secret');
  } finally {
    await browser.close();
  }
});

test('saves the password that the person typed last, also after a button showed it', async () => {
  const browser = await start();
  try {
    let page = await open(browser, `${server.origin}/sign-in-show.html`);
    // The person sees a typo once the button shows the password, and corrects it.
    await page.getByLabel('User name', { exact: true }).fill('ana');
    await page.getByLabel('Password', { exact: true }).fill('hunter3');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
    await page.getByLabel('Password', { exact: true }).fill('hunter2');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveTitle('Fixture signed in');
    await (await saveQuestion(browser)).getByRole('button', { name: 'Save' }).click();
    let settings = await openSettings(browser);
    await expectSaved(settings, 1);
    await expectPassword(settings, `ana · ${siteOf()}`, 'hunter2');

    // Where the button puts a text field in place of the password field, the question waits for
    // the sign-in, and takes what the person typed on in the text field.
    page = await open(browser, `${server.origin}/sign-in-show.html?swap`);
    await page.getByLabel('Other user name').fill('bo');
    await page.getByLabel('Other password', { exact: true }).fill('half');
    await page.getByRole('button', { name: 'Show the other password' }).click();
    const plain = page.getByLabel('Other password as text');
    await expect(plain).toHaveValue('half');
    expect(await shownAfterAWhile(browser, 'dialog')).toBe(0);
    await plain.fill('half-and-more');
    await page.getByRole('button', { name: 'Sign in elsewhere' }).click();
    await expect(page).toHaveTitle('Fixture signed in');
    await (await saveQuestion(browser)).getByRole('button', { name: 'Save' }).click();
    settings = await openSettings(browser);
    await expectSaved(settings, 2);
    await expectPassword(settings, `bo · ${siteOf()}`, 'half-and-more');
  } finally {
    await browser.close();
  }
});

test('asks to save the shown password of a form that hides it again as it is sent', async () => {
  const browser = await start();
  try {
    const page = await open(browser, `${server.origin}/sign-in-show.html?hide`);
    const password = page.getByLabel('Password', { exact: true });
    await page.getByLabel('User name', { exact: true }).fill('ana');
    await password.fill('hunter3');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await password.fill('hunter2');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveTitle('Fixture signed in');
    await (await saveQuestion(browser)).getByRole('button', { name: 'Save' }).click();
    const settings = await openSettings(browser);
    await expectSaved(settings, 1);
    await expectPassword(settings, `ana · ${siteOf()}`, 'hunter2');
  } finally {
    await browser.close();
  }
});

test('asks to save the shown password of a form that puts the password field back as Enter sends it, and stays', async () => {
  const browser = await start();
  try {
    const page = await open(browser, `${server.origin}/sign-in-show.html?hide`);
    await page.getByLabel('Other user name').fill('bo');
    await page.getByLabel('Other password', { exact: true }).fill('half');
    await page.getByRole('button', { name: 'Show the other password' }).click();
    const plain = page.getByLabel('Other password as text');
    await plain.fill('half-and-more');
    await plain.press('Enter');
    await expect(plain).toBeHidden();
    await (await saveQuestion(browser)).getByRole('button', { name: 'Save' }).click();
    const settings = await openSettings(browser);
    await expectSaved(settings, 1);
    await expectPassword(settings, `bo · ${siteOf()}`, 'half-and-more');
  } finally {
    await browser.close();
  }
});

test('asks once for the Down arrow key that the person holds down in a field', async () => {
  const browser = await start();
  try {
    await countFieldReports(browser);
    // The site has no saved password, so no list takes the focus, and the key repeats in the
    // field for as long as it is held.
    const page = await open(browser, signInAt());
    await page.getByLabel('User name').click();
    await expect.poll(() => fieldReports(browser)).toBe(1);
    for (let i = 0; i < 10; i += 1) await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowDown');
    await expect.poll(() => fieldReports(browser)).toBe(2);
    await afterAMoment();
    expect(await fieldReports(browser)).toBe(2);
  } finally {
    await browser.close();
  }
});
