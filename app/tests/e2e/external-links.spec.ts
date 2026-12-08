import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  FixtureServer,
  launch,
  overlayAttached,
  shellState,
  waitForPage,
  type Browser,
} from './harness.ts';
import { MachinePolicies } from './machine-policies.ts';

const server = new FixtureServer();

test.beforeAll(async () => {
  await server.start();
});
test.afterAll(async () => {
  await server.stop();
});

const host = (): string => new URL(server.origin).host;

/** Opens the fixture page in the first tab and replaces the system's way to open links. */
async function start(browser: Browser): Promise<Page> {
  await browser.main.evaluate(({ shell }) => {
    const handed: string[] = [];
    (globalThis as unknown as { openedLinks: string[] }).openedLinks = handed;
    (shell as { openExternal: unknown }).openExternal = (url: string) => {
      handed.push(url);
      return Promise.resolve();
    };
  });
  const field = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  const address = `${server.origin}/external-links.html`;
  await field.fill(address);
  await field.press('Enter');
  return waitForPage(browser, (current) => current === address);
}

/** The addresses that the browser handed to the system. */
function opened(browser: Browser): Promise<string[]> {
  return browser.main.evaluate(() => [
    ...(globalThis as unknown as { openedLinks: string[] }).openedLinks,
  ]);
}

/** The question of the page in the overlay of the window, named by what it wants to open. */
async function question(browser: Browser, program: string): Promise<Locator> {
  const overlay = await waitForPage(browser, (current) => current.startsWith('app://overlay'));
  return overlay.getByRole('dialog', { name: `${host()} wants to open ${program}` });
}

test('asks before a link opens an email program, and opens it only after Open', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    await page.locator('#mail').click();
    const prompt = await question(browser, 'an email program');
    await expect(prompt).toContainText('mailto:team@example.com?subject=Hello');
    const open = prompt.getByRole('button', { name: 'Open' });
    // Open takes no click while the question has just shown.
    await expect(open).toBeDisabled();
    await expect(prompt).toBeVisible();
    // Cancel opens nothing, and the page goes on.
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toBeHidden();
    expect(await opened(browser)).toEqual([]);

    await page.locator('#mail').click();
    await expect(open).toBeVisible();
    await expect(open).toBeEnabled();
    await open.click();
    await expect(prompt).toBeHidden();
    expect(await opened(browser)).toEqual(['mailto:team@example.com?subject=Hello']);
    await expect.poll(() => overlayAttached(browser)).toBe(false);
    await expect(browser.shell.getByRole('tab')).toHaveCount(1);
  } finally {
    await browser.close();
  }
});

test('names the kind of program, and the top-level site for a link in a frame', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    await page.locator('#phone').click();
    const phone = await question(browser, 'a phone app');
    await expect(phone).toBeVisible();
    await phone.getByRole('button', { name: 'Cancel' }).click();
    await expect(phone).toBeHidden();
    // A frame without an origin of its own asks in the name of the page that holds it.
    await page.frameLocator('iframe').getByRole('link').click();
    const framed = await question(browser, 'an email program');
    await expect(framed).toContainText('mailto:frame@example.com');
    await framed.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    await browser.close();
  }
});

test('handles a link to a new tab or a script window without leaving a tab behind', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    await page.locator('#mail-blank').click();
    const prompt = await question(browser, 'an email program');
    await expect(prompt).toContainText('mailto:blank@example.com');
    const open = prompt.getByRole('button', { name: 'Open' });
    await expect(open).toBeEnabled();
    await open.click();
    await expect.poll(() => opened(browser)).toEqual(['mailto:blank@example.com']);
    await expect(browser.shell.getByRole('tab')).toHaveCount(1);

    await page.locator('#open-mail').click();
    await expect(open).toBeVisible();
    await expect(open).toBeEnabled();
    await open.click();
    await expect
      .poll(() => opened(browser))
      .toEqual(['mailto:blank@example.com', 'mailto:window@example.com']);
    expect((await shellState(browser.shell)).tabs).toHaveLength(1);
    expect(await browser.main.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)).toBe(
      1,
    );
  } finally {
    await browser.close();
  }
});

test('asks nothing for a link that a script follows without an input of a person', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    await page.evaluate(() => {
      window.open('mailto:script@example.com');
      location.href = 'mailto:script@example.com';
    });
    await page.waitForTimeout(1000);
    expect(await overlayAttached(browser)).toBe(false);
    expect(await opened(browser)).toEqual([]);
    expect((await shellState(browser.shell)).tabs).toHaveLength(1);
    // The same link after a click asks, so the silence above is not a broken page.
    await page.locator('#mail').click();
    await expect(await question(browser, 'an email program')).toBeVisible();
  } finally {
    await browser.close();
  }
});

test('never offers a link that runs code or opens files', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    await page.locator('#script').click();
    await page.evaluate(() => {
      window.open('file:///etc/hosts');
      window.open('data:text/html,hello');
    });
    await page.waitForTimeout(500);
    expect(await overlayAttached(browser)).toBe(false);
    expect(await opened(browser)).toEqual([]);
    expect((await shellState(browser.shell)).tabs).toHaveLength(1);
  } finally {
    await browser.close();
  }
});

test('blocks a scheme that the organization blocks without asking', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  test.skip(process.platform !== 'linux', 'Writes the policies of the machine as Linux keeps them');
  const policies = new MachinePolicies('e2e-mail-block');
  try {
    policies.set({ URLBlocklist: ['mailto:*'] });
    const browser = await launch();
    try {
      const page = await start(browser);
      await page.locator('#mail').click();
      await page.waitForTimeout(1000);
      expect(await overlayAttached(browser)).toBe(false);
      expect(await opened(browser)).toEqual([]);
      // Other schemes still ask.
      await page.locator('#phone').click();
      await expect(await question(browser, 'a phone app')).toBeVisible();
    } finally {
      await browser.close();
    }
  } finally {
    policies.remove();
  }
});
