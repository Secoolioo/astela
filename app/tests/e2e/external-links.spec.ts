import { expect, test, type Frame, type Locator, type Page } from '@playwright/test';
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

/**
 * The question in the overlay of the window, named by what it wants to open and by the site
 * that asks, the page's own by default.
 */
async function question(browser: Browser, program: string, site = host()): Promise<Locator> {
  const overlay = await waitForPage(browser, (current) => current.startsWith('app://overlay'));
  return overlay.getByRole('dialog', { name: `${site} wants to open ${program}` });
}

/** Adds a frame of another site to the page, with the same links, once it has loaded. */
async function frameOfAnotherSite(page: Page): Promise<Frame> {
  const address = `${server.origin.replace('127.0.0.1', 'localhost')}/external-links.html`;
  await page.evaluate(
    (src) =>
      new Promise<void>((done) => {
        const frame = document.createElement('iframe');
        frame.id = 'other-site';
        frame.src = src;
        frame.addEventListener('load', () => done());
        document.body.append(frame);
      }),
    address,
  );
  const frame = page.frames().find((candidate) => candidate.url() === address);
  if (frame === undefined) throw new Error('The frame of another site did not load');
  return frame;
}

/** The address of a server of another site that leads to a link to another program. */
function redirector(link: string): string {
  const other = server.origin.replace('127.0.0.1', 'localhost');
  return `${other}/external-links.html?redirect=${encodeURIComponent(link)}`;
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

test('names the kind of program, and the page for a link in a frame without an origin of its own', async () => {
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

test('names the frame of another site that follows a link, after an input to that frame', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    const frame = await frameOfAnotherSite(page);
    const other = new URL(frame.url()).host;
    // A click on the page lets the frame of another site ask nothing, in no name, and the page
    // keeps the click for its own link.
    await page.locator('#script').click();
    await frame.evaluate(() => {
      location.href = 'mailto:frame-script@example.com';
    });
    await page.waitForTimeout(500);
    expect(await overlayAttached(browser)).toBe(false);
    await page.evaluate(() => {
      location.href = 'mailto:page-script@example.com';
    });
    const own = await question(browser, 'an email program');
    await expect(own).toContainText('mailto:page-script@example.com');
    await own.getByRole('button', { name: 'Cancel' }).click();
    await expect(own).toBeHidden();
    // A click on the frame's own link asks in the name of the frame's site.
    await page.frameLocator('#other-site').locator('#mail').click();
    const framed = await question(browser, 'an email program', other);
    await expect(framed).toContainText('mailto:team@example.com?subject=Hello');
    const open = framed.getByRole('button', { name: 'Open' });
    await expect(open).toBeEnabled();
    await open.click();
    await expect.poll(() => opened(browser)).toEqual(['mailto:team@example.com?subject=Hello']);
    // A frame without an address of its own that the frame made has the frame's site.
    await page.frameLocator('#other-site').locator('#script').click();
    await frame.evaluate(() => {
      const child = document.createElement('iframe');
      document.body.append(child);
      child.contentDocument?.write('<script>location.href = "mailto:child@example.com"</script>');
    });
    const child = await question(browser, 'an email program', other);
    await expect(child).toContainText('mailto:child@example.com');
    await child.getByRole('button', { name: 'Cancel' }).click();
    await expect(child).toBeHidden();
    expect(await opened(browser)).toEqual(['mailto:team@example.com?subject=Hello']);
  } finally {
    await browser.close();
  }
});

test('names the frame of another site whose link opens a window, and never the page', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    const frame = await frameOfAnotherSite(page);
    const other = new URL(frame.url()).host;
    await page.frameLocator('#other-site').locator('#mail-blank').click();
    const prompt = await question(browser, 'an email program', other);
    await expect(prompt).toContainText('mailto:blank@example.com');
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toBeHidden();
    // The page's own link to the address that a script of the frame opens next lends it no name.
    await page.locator('#mail-window').click();
    const own = await question(browser, 'an email program');
    await expect(own).toContainText('mailto:window@example.com');
    await own.getByRole('button', { name: 'Cancel' }).click();
    await expect(own).toBeHidden();
    // A window that a script of the frame opens names no frame, so it asks nothing.
    await page.frameLocator('#other-site').locator('#open-mail').click();
    await page.waitForTimeout(1000);
    expect(await overlayAttached(browser)).toBe(false);
    expect(await opened(browser)).toEqual([]);
    expect((await shellState(browser.shell)).tabs).toHaveLength(1);
  } finally {
    await browser.close();
  }
});

test('names the server that redirects a frame of the page, only after a click in that site', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    const other = new URL((await frameOfAnotherSite(page)).url()).host;
    const load = (link: string): Promise<void> =>
      page.evaluate((src) => {
        const frame = document.createElement('iframe');
        frame.src = src;
        document.body.append(frame);
      }, redirector(link));
    // A click on the page lets the server that the page loads a frame from ask nothing.
    await page.locator('#script').click();
    await load('tel:+4930111');
    await page.waitForTimeout(1000);
    expect(await overlayAttached(browser)).toBe(false);
    // The same after a click in a frame of that site asks in its name, so the frame did redirect.
    await page.frameLocator('#other-site').locator('#script').click();
    await load('tel:+4930222');
    const prompt = await question(browser, 'a phone app', other);
    await expect(prompt).toContainText('tel:+4930222');
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toBeHidden();
    expect(await opened(browser)).toEqual([]);
  } finally {
    await browser.close();
  }
});

test('names the server that a link of the page leads through', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    const address = redirector('example-meeting:join/123');
    await page.locator('#mail').evaluate((link, href) => link.setAttribute('href', href), address);
    await page.locator('#mail').click();
    const prompt = await question(browser, 'another program', new URL(address).host);
    await expect(prompt).toContainText('example-meeting:join/123');
    const open = prompt.getByRole('button', { name: 'Open' });
    await expect(open).toBeEnabled();
    await open.click();
    await expect.poll(() => opened(browser)).toEqual(['example-meeting:join/123']);
  } finally {
    await browser.close();
  }
});

test('asks for a link in a shadow root and one with the middle button beside a frame of another site', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    await frameOfAnotherSite(page);
    await page.locator('#mail-shadow').click();
    const prompt = await question(browser, 'an email program');
    await expect(prompt).toContainText('mailto:shadow@example.com');
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toBeHidden();
    await page.locator('#mail').click({ button: 'middle' });
    await expect(prompt).toContainText('mailto:team@example.com?subject=Hello');
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toBeHidden();
    expect((await shellState(browser.shell)).tabs).toHaveLength(1);
  } finally {
    await browser.close();
  }
});

test('marks a long address as shortened, and hands all of it to the system', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    const address = `mailto:team@example.com?body=${'a'.repeat(300)}&bcc=other@example.com`;
    await page.locator('#mail').evaluate((link, href) => link.setAttribute('href', href), address);
    await page.locator('#mail').click();
    const prompt = await question(browser, 'an email program');
    await expect(prompt).toContainText(`${address.slice(0, 299)}…`);
    const open = prompt.getByRole('button', { name: 'Open' });
    await expect(open).toBeEnabled();
    await open.click();
    await expect.poll(() => opened(browser)).toEqual([address]);
  } finally {
    await browser.close();
  }
});

test('asks for a phone number with spaces, and hands it to the system escaped', async () => {
  const browser = await launch();
  try {
    const page = await start(browser);
    await page.locator('#phone-spaces').click();
    const prompt = await question(browser, 'a phone app');
    await expect(prompt).toContainText('tel:+49%2030%201234567');
    const open = prompt.getByRole('button', { name: 'Open' });
    await expect(open).toBeEnabled();
    await open.click();
    await expect.poll(() => opened(browser)).toEqual(['tel:+49%2030%201234567']);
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
