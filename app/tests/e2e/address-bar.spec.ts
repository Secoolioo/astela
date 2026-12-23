import { expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  FixtureServer,
  focusPage,
  launch,
  overlayAttached,
  overlayPage,
  pressNative,
  shellState,
  waitForPage,
  type Browser,
} from './harness.ts';
import { selfSignedCertificate } from './tls.ts';

const server = new FixtureServer();

test.beforeAll(async () => {
  await server.start();
});
test.afterAll(async () => {
  await server.stop();
});

/** Leads names of the test to servers on this computer, on every port. */
const mapTo = (names: Readonly<Record<string, number | string>>): string[] => [
  `--host-resolver-rules=${Object.entries(names)
    .map(([name, port]) => `MAP ${name} 127.0.0.1:${String(port)}`)
    .join(',')}`,
  '--no-proxy-server',
];

async function open(browser: Browser, url: string): Promise<void> {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill(url);
  await address.press('Enter');
}

/**
 * Asks the guards of the browser whether a page may navigate to an address, in each event in
 * which Chromium asks them: for the main frame, for a redirect and for a frame. Chromium stops
 * a web page that links to a local file or a page source before it asks, so only a test can
 * reach the guards, the second lock, with such an address.
 * @param browser - The running browser.
 * @param page - The start of the address of the page.
 * @param to - Where the page navigates.
 * @returns Whether the guards stopped the navigation, in each event; nothing without the page.
 */
function stoppedNavigations(
  browser: Browser,
  page: string,
  to: string,
): Promise<boolean[] | undefined> {
  return browser.main.evaluate(
    ({ webContents }, { start, url }) => {
      const contents = webContents.getAllWebContents().find((c) => c.getURL().startsWith(start));
      if (contents === undefined) return undefined;
      return ['will-navigate', 'will-redirect', 'will-frame-navigate'].map((name) => {
        let stopped = false;
        contents.emit(name, {
          url,
          isMainFrame: name !== 'will-frame-navigate',
          isSameDocument: false,
          preventDefault: () => {
            stopped = true;
          },
        });
        return stopped;
      });
    },
    { start: page, url: to },
  );
}

/**
 * Holds back each message that tells the shell its state, so that the shell learns of a
 * change only some time after the browser made it, as on a busy computer. A message that comes
 * due after the shell closed, as while the browser quits, is dropped, as the browser drops its
 * own: sending it would throw, and the box in which Electron shows an error of the browser
 * process would keep the browser from quitting.
 * @param browser - The running browser.
 * @param delay - How long each message waits, in milliseconds.
 */
async function delayShellState(browser: Browser, delay: number): Promise<void> {
  await browser.main.evaluate(({ webContents }, wait) => {
    const shell = webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith('app://shell'));
    if (shell === undefined) throw new Error('The shell was not found');
    const send = shell.send.bind(shell);
    shell.send = (channel: string, ...args: unknown[]): void => {
      if (channel === 'shell.stateChanged') {
        setTimeout(() => {
          if (!shell.isDestroyed()) send(channel, ...args);
        }, wait);
      } else send(channel, ...args);
    };
  }, delay);
}

/**
 * Holds back the browser's answer to the shell's request for a new tab.
 * @param browser - The running browser.
 * @param delay - How long the answer waits, in milliseconds.
 */
async function delayNewTabAnswer(browser: Browser, delay: number): Promise<void> {
  await browser.shell.evaluate((wait) => {
    const shell = document.querySelector('app-shell') as unknown as {
      bridge: { invoke(channel: string, request: unknown): Promise<unknown> };
    };
    const bridge = shell.bridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.invoke = (channel, request) => {
      const answer = invoke(channel, request);
      return channel === 'tabs.open'
        ? answer.then((value) => new Promise((done) => setTimeout(() => done(value), wait)))
        : answer;
    };
  }, delay);
}

/**
 * Holds back a command that the browser sends the shell, such as the one that tells it that a
 * suggestion opened. A command that comes due after the shell closed is dropped, as in
 * {@link delayShellState}.
 * @param browser - The running browser.
 * @param command - The command.
 * @param delay - How long it waits, in milliseconds.
 */
async function delayShellCommand(browser: Browser, command: string, delay: number): Promise<void> {
  await browser.main.evaluate(
    ({ webContents }, { held, wait }) => {
      const shell = webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith('app://shell'));
      if (shell === undefined) throw new Error('The shell was not found');
      const send = shell.send.bind(shell);
      shell.send = (channel: string, ...args: unknown[]): void => {
        if (channel === 'shell.command' && args[0] === held) {
          setTimeout(() => {
            if (!shell.isDestroyed()) send(channel, ...args);
          }, wait);
        } else send(channel, ...args);
      };
    },
    { held: command, wait: delay },
  );
}

/**
 * Lets Enter on a marked suggestion find none, as when a newer list without the mark came
 * first, and holds back the browser's answer, after which the shell opens what was typed.
 * @param browser - The running browser.
 * @param delay - How long the answer waits, in milliseconds.
 */
async function loseMarkedSuggestion(browser: Browser, delay: number): Promise<void> {
  await browser.shell.evaluate((wait) => {
    const shell = document.querySelector('app-shell') as unknown as {
      bridge: { invoke(channel: string, request: unknown): Promise<unknown> };
    };
    const bridge = shell.bridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.invoke = async (channel, request) => {
      if (channel !== 'omnibox.accept') return invoke(channel, request);
      await invoke('omnibox.close', {});
      const answer = await invoke(channel, request);
      return new Promise((done) => setTimeout(() => done(answer), wait));
    };
  }, delay);
}

/** Opens a page in the first tab and returns its address. */
async function openFirstPage(browser: Browser): Promise<string> {
  const first = `${server.origin}/index.html`;
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await open(browser, first);
  await waitForPage(browser, (url) => url.endsWith('/index.html'));
  await expect(address).toHaveValue(first);
  return first;
}

/** The addresses of the tabs, in their order. */
async function tabUrls(browser: Browser): Promise<string[]> {
  return (await shellState(browser.shell)).tabs.map((tab) => tab.url);
}

/**
 * Lets the shell see where the focus is: Playwright pretends that a page it drives always has
 * the focus, so the shell would never notice that the focus went to the page or to the list.
 */
async function useRealFocus(browser: Browser): Promise<void> {
  const session = await browser.shell.context().newCDPSession(browser.shell);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

/** Whether the view of the browser's own page at the start of an address has the focus. */
function viewFocused(browser: Browser, prefix: string): Promise<boolean> {
  return browser.main.evaluate(
    ({ webContents }, start) =>
      webContents
        .getAllWebContents()
        .some((contents) => contents.getURL().startsWith(start) && contents.isFocused()),
    prefix,
  );
}

test('keeps what was typed in the address bar of each tab until it is entered', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    await open(browser, `${server.origin}/index.html`);
    await waitForPage(browser, (url) => url.endsWith('/index.html'));
    await shell.getByRole('button', { name: 'New tab' }).click();
    await open(browser, `${server.origin}/second.html`);
    await waitForPage(browser, (url) => url.endsWith('/second.html'));
    // Typed in the second tab, and not entered: the first tab still shows its own address.
    await address.click();
    await address.fill('typed in the second tab');
    await pressNative(browser, 'Tab', ['control']);
    await expect(shell.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute(
      'title',
      'Fixture home',
    );
    await expect(address).toHaveValue(`${server.origin}/index.html`);
    await pressNative(browser, 'Tab', ['control']);
    await expect(address).toHaveValue('typed in the second tab');
    // Escape brings back the address of the page.
    await address.focus();
    await address.press('Escape');
    await expect(address).toHaveValue(`${server.origin}/second.html`);
  } finally {
    await browser.close();
  }
});

test('keeps what is typed right after a click on New tab for the new tab, however late the shell learns of it', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const first = await openFirstPage(browser);
    const second = `${server.origin}/second.html`;
    // The browser answers at once, but its state with the new tab reaches the shell only
    // after the address bar was typed into.
    await delayShellState(browser, 600);
    await shell.getByRole('button', { name: 'New tab' }).click();
    await address.fill(second);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(second);
    await address.press('Enter');
    await waitForPage(browser, (url) => url.endsWith('/second.html'));
    await expect.poll(() => tabUrls(browser)).toEqual([first, second]);
    // The tab that was active before kept its page and its address.
    await tabs.nth(0).click();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(first);
  } finally {
    await browser.close();
  }
});

test('keeps what was typed when a switch of tabs moves the focus into the page', async () => {
  const browser = await launch();
  try {
    await useRealFocus(browser);
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    await open(browser, `${server.origin}/index.html`);
    await waitForPage(browser, (url) => url.endsWith('/index.html'));
    await shell.getByRole('button', { name: 'New tab' }).click();
    await open(browser, `${server.origin}/second.html`);
    await waitForPage(browser, (url) => url.endsWith('/second.html'));
    await focusPage(browser, browser.shell);
    await address.click();
    await address.fill('typed in the second tab');
    // The browser shows the other tab and gives its page the focus, as after a real key press.
    await pressNative(browser, 'Tab', ['control']);
    await expect(shell.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute(
      'title',
      'Fixture home',
    );
    await expect.poll(() => viewFocused(browser, 'app://shell')).toBe(false);
    await pressNative(browser, 'Tab', ['control'], `${server.origin}/index.html`);
    await expect(shell.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute(
      'title',
      'Fixture second',
    );
    await expect(address).toHaveValue('typed in the second tab');
  } finally {
    await browser.close();
  }
});

test('loads what is entered right after a click on New tab in the new tab, also before the browser answered', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const first = await openFirstPage(browser);
    const second = `${server.origin}/second.html`;
    // The state with the new tab reaches the shell before the answer to its request, and
    // both come after the address was typed and entered.
    await delayShellState(browser, 600);
    await delayNewTabAnswer(browser, 1200);
    await shell.getByRole('button', { name: 'New tab' }).click();
    await address.fill(second);
    await address.press('Enter');
    await waitForPage(browser, (url) => url.endsWith('/second.html'));
    await expect.poll(() => tabUrls(browser)).toEqual([first, second]);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(second);
    // The tab that was active before kept its page and its address.
    await tabs.nth(0).click();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(first);
  } finally {
    await browser.close();
  }
});

test('closes the suggestions and leaves the focus and the text in the address bar', async () => {
  const browser = await launch();
  try {
    await useRealFocus(browser);
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    await open(browser, `${server.origin}/index.html`);
    await waitForPage(browser, (url) => url.endsWith('/index.html'));
    await focusPage(browser, browser.shell);
    await address.click();
    await address.pressSequentially('fixture');
    const overlay = await overlayPage(browser);
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    await expect(list).toBeVisible();
    // Escape closes the list; the typing goes on in the address bar.
    await address.press('Escape');
    await expect(list).toBeHidden();
    await expect(address).toHaveValue('fixture');
    expect(await viewFocused(browser, 'app://shell')).toBe(true);
    // A field that becomes empty closes the list, too, and keeps the focus.
    await address.pressSequentially(' home');
    await expect(list).toBeVisible();
    await address.fill('');
    await expect(list).toBeHidden();
    expect(await viewFocused(browser, 'app://shell')).toBe(true);
  } finally {
    await browser.close();
  }
});

for (const { clicks, stateFirst } of [
  { clicks: 1, stateFirst: true },
  { clicks: 1, stateFirst: false },
  { clicks: 2, stateFirst: true },
  { clicks: 2, stateFirst: false },
]) {
  const opens =
    clicks === 1
      ? 'a new tab opens and after it shows for that tab'
      : 'two new tabs open and after they show for the second one';
  const order = stateFirst
    ? 'the shell learns of a new tab before the browser answers'
    : 'the browser answers before the shell learns of a new tab';
  test(`keeps what is typed while ${opens}, when ${order}`, async () => {
    const browser = await launch();
    try {
      const shell = browser.shell;
      const address = shell.getByRole('textbox', { name: 'Address and search bar' });
      const tabs = shell.getByRole('tab');
      const first = await openFirstPage(browser);
      const second = `${server.origin}/second.html`;
      const typedBefore = second.slice(0, 10);
      await delayShellState(browser, 600);
      if (stateFirst) await delayNewTabAnswer(browser, 1200);
      for (let click = 0; click < clicks; click += 1) {
        await shell.getByRole('button', { name: 'New tab' }).click();
      }
      // Part of the address is typed before the shell knows of any new tab, the rest once
      // the tab of the last click shows.
      await address.fill(typedBefore);
      await expect(tabs.nth(clicks)).toHaveAttribute('aria-selected', 'true');
      await expect(address).toHaveValue(typedBefore);
      await shell.keyboard.type(second.slice(typedBefore.length));
      await expect(address).toHaveValue(second);
      await shell.keyboard.press('Enter');
      await waitForPage(browser, (url) => url.endsWith('/second.html'));
      const opened = Array.from({ length: clicks - 1 }, () => 'app://newtab/');
      await expect.poll(() => tabUrls(browser)).toEqual([first, ...opened, second]);
      // The tab of an earlier click shows the new tab page and nothing that was typed.
      if (clicks === 2) {
        await tabs.nth(1).click();
        await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
        await expect(address).toHaveValue('');
      }
      // The tab that was active before kept its page and its address.
      await tabs.nth(0).click();
      await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
      await expect(address).toHaveValue(first);
    } finally {
      await browser.close();
    }
  });
}

test('takes what is typed right after a click on New tab into the address bar of the new tab', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const first = await openFirstPage(browser);
    const second = `${server.origin}/second.html`;
    // The keys are typed at once, without a click into the address bar, and before the
    // shell knows of the new tab.
    await delayShellState(browser, 600);
    await shell.getByRole('button', { name: 'New tab' }).click();
    await shell.keyboard.type(second);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(second);
    await shell.keyboard.press('Enter');
    await waitForPage(browser, (url) => url.endsWith('/second.html'));
    await expect.poll(() => tabUrls(browser)).toEqual([first, second]);
    // The tab that was active before kept its page and its address.
    await tabs.nth(0).click();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(first);
  } finally {
    await browser.close();
  }
});

test('keeps what is typed for a new tab with that tab when a further click on New tab leaves it', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const newTab = shell.getByRole('button', { name: 'New tab' });
    const first = await openFirstPage(browser);
    const second = `${server.origin}/second.html`;
    // Both clicks and what is typed after each come before the shell knows of either tab.
    await delayShellState(browser, 1500);
    await newTab.click();
    await shell.keyboard.type('typed for the first new tab');
    await newTab.click();
    await expect(address).toHaveValue('');
    await shell.keyboard.type(second);
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(second);
    await shell.keyboard.press('Enter');
    await waitForPage(browser, (url) => url.endsWith('/second.html'));
    await expect.poll(() => tabUrls(browser)).toEqual([first, 'app://newtab/', second]);
    // The tab of the first click kept what was typed for it, as when the focus leaves the
    // address bar.
    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue('typed for the first new tab');
    // The tab that was active before kept its page and its address.
    await tabs.nth(0).click();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(first);
  } finally {
    await browser.close();
  }
});

test('opens a suggestion that is clicked after the press moved the focus to the list', async () => {
  const browser = await launch();
  try {
    await useRealFocus(browser);
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    await open(browser, `${server.origin}/index.html`);
    await waitForPage(browser, (url) => url.endsWith('/index.html'));
    await shell.getByRole('button', { name: 'New tab' }).click();
    await focusPage(browser, browser.shell);
    await address.click();
    await address.pressSequentially('fixture home');
    const overlay = await overlayPage(browser);
    const tab = overlay
      .getByRole('listbox', { name: 'Suggestions' })
      .getByRole('option', { name: /Fixture home.*Switch to this tab/ });
    await expect(tab).toBeVisible();
    // A press of the mouse gives the list the focus before the click arrives.
    await focusPage(browser, overlay);
    await tab.click();
    await expect(shell.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute(
      'title',
      'Fixture home',
    );
  } finally {
    await browser.close();
  }
});

/** Where the view of the overlay lies in the window, as the browser process placed it. */
function overlayBounds(browser: Browser): Promise<Electron.Rectangle | undefined> {
  return browser.main.evaluate(({ BaseWindow }) => {
    const child = (BaseWindow.getAllWindows()[0]?.contentView.children ?? []).find(
      (view) =>
        'webContents' in view &&
        (view as Electron.WebContentsView).webContents.getURL().startsWith('app://overlay'),
    );
    return child?.getBounds();
  });
}

/**
 * The gray levels of a row or a column of pixels of the window as it shows them, from its
 * first pixel on: the overlay's pixels lie over those of the tab's page. Electron draws each
 * view of the window on its own, so both are captured and put together here.
 * @param browser - The running browser.
 * @param area - The pixels, in the window: one column or one row.
 */
function windowPixels(browser: Browser, area: Electron.Rectangle): Promise<number[]> {
  return browser.main.evaluate(async ({ BaseWindow }, rect) => {
    const views = (BaseWindow.getAllWindows()[0]?.contentView.children ?? []).flatMap((view) =>
      'webContents' in view ? [view as Electron.WebContentsView] : [],
    );
    const count = rect.width * rect.height;
    /** The green channel and the alpha of each pixel of a view, none outside it. */
    const capture = async (
      view: Electron.WebContentsView | undefined,
    ): Promise<(index: number) => readonly [number, number] | undefined> => {
      if (view === undefined) return () => undefined;
      const bounds = view.getBounds();
      // The part of the area that lies inside the view, in the view.
      const left = Math.max(rect.x, bounds.x);
      const top = Math.max(rect.y, bounds.y);
      const right = Math.min(rect.x + rect.width, bounds.x + bounds.width);
      const end = Math.min(rect.y + rect.height, bounds.y + bounds.height);
      if (right <= left || end <= top) return () => undefined;
      const image = await view.webContents.capturePage({
        x: left - bounds.x,
        y: top - bounds.y,
        width: right - left,
        height: end - top,
      });
      const data = image.toBitmap();
      // A screen with more pixels than CSS pixels gives more of them.
      const scale = Math.max(
        1,
        Math.round(Math.sqrt(data.length / 4 / ((right - left) * (end - top)))),
      );
      const width = (right - left) * scale;
      return (index) => {
        const x = rect.x + (rect.width === 1 ? 0 : index);
        const y = rect.y + (rect.height === 1 ? 0 : index);
        if (x < left || x >= right || y < top || y >= end) return undefined;
        const at = ((y - top) * scale * width + (x - left) * scale) * 4;
        // The bitmap is BGRA, with its colors premultiplied by the alpha.
        return [data[at + 1] ?? 0, data[at + 3] ?? 0];
      };
    };
    const overlay = await capture(
      views.find((view) => view.webContents.getURL().startsWith('app://overlay')),
    );
    const page = await capture(views.find((view) => view.webContents.getURL().startsWith('http')));
    return Array.from({ length: count }, (_, index) => {
      const below = page(index)?.[0] ?? 0;
      const above = overlay(index);
      return above === undefined ? below : Math.round(above[0] + (below * (255 - above[1])) / 255);
    });
  }, area);
}

test('gives the suggestions room for their shadow and shows an address once', async () => {
  const browser = await launch([], { settings: { 'appearance.colorMode': 'dark' } });
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    // A white page below the dark list shows its shadow most. It holds nothing, so that only the
    // shadow changes its pixels beside the list: its heading, in the fonts of macOS, reaches the
    // pixels that the test reads.
    await open(browser, `${server.origin}/index.html`);
    const page = await waitForPage(browser, (url) => url.endsWith('/index.html'));
    await page.evaluate(() => document.body.replaceChildren());
    await address.click();
    await address.pressSequentially('example.com');
    const overlay = await overlayPage(browser);
    // Playwright gives the pages that it attaches to the light color scheme.
    await overlay.emulateMedia({ colorScheme: 'dark' });
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    const row = list.locator('[role="option"][data-kind="url"]');
    await expect(row).toBeVisible();
    // The address that Enter opens is its own title, and shows once.
    await expect(row).toHaveText(/^\s*https:\/\/example\.com\/?\s*$/);
    // The list drops in from above; its pixels count once it is in place.
    await list.evaluate((element) =>
      Promise.all(element.getAnimations().map((motion) => motion.finished)),
    );
    const field = await shell.locator('.address').boundingBox();
    if (field === null) throw new Error('The address bar is not laid out');
    // The view of the overlay holds the list and 24 px beside it and 32 px below it, where the
    // shadow fades out, and the list lines up with the address bar.
    await expect
      .poll(async () => {
        const bounds = await overlayBounds(browser);
        const box = await list.boundingBox();
        const rows = await list.evaluate((element) =>
          [...element.children].map((child) => child.getBoundingClientRect().bottom),
        );
        return bounds === undefined || box === null
          ? undefined
          : {
              x: box.x,
              y: box.y,
              width: bounds.width - box.width,
              height: bounds.height - box.height,
              left: bounds.x + box.x,
              // The list ends with its last row and its border.
              after: box.y + box.height - (rows.at(-1) ?? 0),
            };
      })
      .toEqual({ x: 24, y: 0, width: 48, height: 32, left: Math.round(field.x), after: 1 });
    const bounds = await overlayBounds(browser);
    if (bounds === undefined) throw new Error('The overlay is not part of the window');
    // Across the bottom edge of the view and its side, the page is white again: the window
    // shows no step where the view ends. The shadow is 2 of its blurs, 2 × 12 px, from there,
    // where it has 2.3 % of its strength, about 2.5 levels in the dark mode, which the
    // rendering of each system rounds; the 12 px of before left 41 levels.
    const middle = bounds.x + Math.round(bounds.width / 2);
    const bottom = await windowPixels(browser, {
      x: middle,
      y: bounds.y + bounds.height - 2,
      width: 1,
      height: 4,
    });
    expect(Math.abs((bottom[1] ?? 0) - (bottom[2] ?? 0)), bottom.join(' ')).toBeLessThanOrEqual(3);
    expect(bottom[3]).toBe(255);
    const side = await windowPixels(browser, {
      x: bounds.x - 2,
      y: bounds.y + Math.round(bounds.height / 2),
      width: 4,
      height: 1,
    });
    expect(Math.abs((side[1] ?? 0) - (side[2] ?? 0)), side.join(' ')).toBeLessThanOrEqual(3);
    expect(side[0]).toBe(255);
  } finally {
    await browser.close();
  }
});

test('closes the suggestions on a press beside them and gives the focus to the page', async () => {
  const browser = await launch();
  try {
    await useRealFocus(browser);
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    await open(browser, `${server.origin}/index.html`);
    await waitForPage(browser, (url) => url.endsWith('/index.html'));
    await focusPage(browser, shell);
    await address.click();
    await address.pressSequentially('example.com');
    const overlay = await overlayPage(browser);
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    await expect(list).toBeVisible();
    const box = await list.boundingBox();
    if (box === null) throw new Error('The list is not laid out');
    // A press gives the overlay the focus before the page in it sees the press.
    await focusPage(browser, overlay);
    await overlay.mouse.click(box.x + box.width / 2, box.y + box.height + 6);
    await expect(list).toBeHidden();
    await expect.poll(() => viewFocused(browser, server.origin)).toBe(true);
    expect(await overlayAttached(browser)).toBe(false);
  } finally {
    await browser.close();
  }
});

test('suggests bookmarks right after a start on the new tab page', async () => {
  const first = await launch();
  const profile = first.profile;
  try {
    await open(first, `${server.origin}/index.html`);
    await waitForPage(first, (url) => url.endsWith('/index.html'));
    await expect(first.shell.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute(
      'title',
      'Fixture home',
    );
    const star = first.shell.getByRole('button', { name: 'Bookmark this page' });
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await first.close({ keepProfile: true });
  }
  // Nothing loads the bookmarks at a start on the new tab page but the suggestions.
  const browser = await launch([], { profile, settings: { 'startup.page': 'newtab' } });
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.pressSequentially('fixture home');
    const overlay = await overlayPage(browser);
    await expect(overlay.locator('[role="option"][data-kind="bookmark"]')).toContainText(
      'Fixture home',
    );
  } finally {
    await browser.close();
  }
});

test('shows the host first and how secure the connection of the page is', async () => {
  const secure = createSecureServer(selfSignedCertificate(), (_request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Secure</title><p>Loaded securely</p>');
  });
  await new Promise<void>((done) => secure.listen(0, '127.0.0.1', done));
  const { port } = secure.address() as AddressInfo;
  const names = {
    'secure.astela-e2e.net': port,
    'plain.astela-e2e.net': new URL(server.origin).port,
  };
  const browser = await launch(mapTo(names), {
    settings: { 'privacy.httpsFirst': false },
  });
  try {
    await browser.main.evaluate(({ session }) => {
      session
        .fromPartition('persist:default')
        .setCertificateVerifyProc((request, callback) =>
          callback(request.hostname === 'secure.astela-e2e.net' ? 0 : -3),
        );
    });
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    await open(browser, 'https://secure.astela-e2e.net/page?q=1');
    await waitForPage(browser, (url) => url.startsWith('https://secure.astela-e2e.net/'));
    // The chip of a web page opens site information, so it is a button.
    await expect(shell.getByRole('button', { name: 'Connection is secure' })).toBeVisible();
    await expect(shell.getByRole('button', { name: 'Connection is secure' })).toHaveAttribute(
      'aria-haspopup',
      'dialog',
    );
    // The field keeps the whole address; the view of it starts with the host, without https.
    await expect(address).toHaveValue('https://secure.astela-e2e.net/page?q=1');
    await expect(shell.locator('.url .host')).toHaveText('secure.astela-e2e.net');
    await expect(shell.locator('.url .rest')).toHaveText('/page?q=1');
    // Editing shows the address as it is.
    await address.focus();
    await expect(shell.locator('.url')).toHaveCount(0);
    await address.blur();
    // A site without encryption says so.
    await open(browser, 'http://plain.astela-e2e.net/index.html');
    await expect(shell.getByRole('button', { name: 'Not secure' })).toContainText('Not secure');
    // The browser's own pages say whose they are.
    await open(browser, 'app://settings');
    await expect(shell.getByRole('img', { name: 'Page of Astela' })).toBeVisible();
  } finally {
    await browser.close();
    await new Promise<void>((done) => secure.close(() => done()));
  }
});

test('says that a site whose certificate is not trusted is not secure, also after continuing, and nothing about pages that failed', async () => {
  const secure = createSecureServer(selfSignedCertificate(), (_request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Untrusted</title><p>Behind the warning</p>');
  });
  await new Promise<void>((done) => secure.listen(0, '127.0.0.1', done));
  const { port } = secure.address() as AddressInfo;
  const names = {
    'secure.astela-e2e.net': port,
    'untrusted.astela-e2e.net': port,
    'plain.astela-e2e.net': new URL(server.origin).port,
  };
  const browser = await launch(mapTo(names));
  try {
    // Only one of the names that lead to the server gets a certificate that the browser trusts.
    await browser.main.evaluate(({ session }) => {
      session
        .fromPartition('persist:default')
        .setCertificateVerifyProc((request, callback) =>
          callback(request.hostname === 'secure.astela-e2e.net' ? 0 : -3),
        );
    });
    const shell = browser.shell;
    const notSecure = shell.getByRole('button', { name: 'Not secure' });
    const secureConnection = shell.getByRole('button', { name: 'Connection is secure' });
    // A page that could not be loaded, here from a server without encryption, shows nothing
    // about its connection.
    await open(browser, 'https://plain.astela-e2e.net/');
    await expect(shell.getByRole('region', { name: "This page can't be reached" })).toBeVisible();
    await expect(shell.locator('.security')).toHaveCount(0);
    // The warning about the certificate says that the connection is not secure. Windows checks
    // an unknown certificate with the system, which can look for its issuer on the network
    // first; the warning shows once the check has failed.
    const url = 'https://untrusted.astela-e2e.net/';
    await open(browser, url);
    const problem = shell.getByRole('region', { name: "Your connection isn't private" });
    await expect(problem).toBeVisible({ timeout: 30_000 });
    await expect(notSecure).toContainText('Not secure');
    await expect(secureConnection).toHaveCount(0);
    // So does the page once the certificate is accepted, and every page of the site in any tab.
    await problem.getByText('Details').click();
    await problem.getByRole('button', { name: 'Continue to untrusted.astela-e2e.net' }).click();
    const page = await waitForPage(browser, (current) => current === url);
    await expect(page.getByText('Behind the warning')).toBeVisible();
    await expect(problem).toBeHidden();
    await expect(notSecure).toContainText('Not secure');
    await expect(secureConnection).toHaveCount(0);
    await shell.getByRole('button', { name: 'New tab' }).click();
    await open(browser, `${url}again.html`);
    const again = await waitForPage(browser, (current) => current === `${url}again.html`);
    await expect(again.getByText('Behind the warning')).toBeVisible();
    await expect(notSecure).toContainText('Not secure');
    await expect(secureConnection).toHaveCount(0);
    // A site with a trusted certificate stays secure.
    const trusted = 'https://secure.astela-e2e.net/';
    await open(browser, trusted);
    const trustedPage = await waitForPage(browser, (current) => current === trusted);
    await expect(secureConnection).toBeVisible();
    await expect(notSecure).toHaveCount(0);
    // A page that crashed shows nothing about its connection either. As in the test of crashed
    // pages, the test ends the process of the page at once, the same way on every system.
    await expect.poll(() => trustedPage.evaluate(() => document.readyState)).toBe('complete');
    await browser.main.evaluate(({ webContents }, address) => {
      const contents = webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL() === address);
      if (contents === undefined) throw new Error(`No page shows ${address}`);
      process.kill(contents.getOSProcessId(), 'SIGKILL');
    }, trusted);
    await expect(shell.getByRole('region', { name: 'This page crashed' })).toBeVisible();
    await expect(shell.locator('.security')).toHaveCount(0);
  } finally {
    await browser.close();
    await new Promise<void>((done) => secure.close(() => done()));
  }
});

test('shows that the active tab loads along the bottom of the toolbar', async () => {
  // A page that answers only when the test lets it.
  let answer: (() => void) | undefined;
  const slow: Server = createServer((_request, response) => {
    answer = () => {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><title>Slow</title><p>Here at last</p>');
    };
  });
  await new Promise<void>((done) => slow.listen(0, '127.0.0.1', done));
  const { port } = slow.address() as AddressInfo;
  const browser = await launch();
  try {
    const progress = browser.shell.locator('nav .progress');
    await open(browser, `http://127.0.0.1:${String(port)}/slow`);
    await expect(progress).toBeAttached();
    await expect.poll(() => answer !== undefined).toBe(true);
    answer?.();
    await waitForPage(browser, (url) => url.endsWith('/slow'));
    await expect(progress).toHaveCount(0);
  } finally {
    await browser.close();
    await new Promise<void>((done) => slow.close(() => done()));
  }
});

test('suggests visited pages and open tabs below the address bar and opens them', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const active = shell.locator('[role="tab"][aria-selected="true"]');
    await open(browser, `${server.origin}/index.html`);
    await waitForPage(browser, (url) => url.endsWith('/index.html'));
    // The history keeps the title that a page showed. A page left before its title arrived,
    // as on a busy machine, has none, and the typed words would not find it.
    await expect(active).toHaveAttribute('title', 'Fixture home');
    await open(browser, `${server.origin}/second.html`);
    await waitForPage(browser, (url) => url.endsWith('/second.html'));
    await expect(active).toHaveAttribute('title', 'Fixture second');
    await shell.getByRole('button', { name: 'New tab' }).click();
    // A visited page, chosen with the arrow keys, opens in the active tab.
    await address.pressSequentially('fixture home');
    const overlay = await overlayPage(browser);
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    const home = list.getByRole('option', { name: /Fixture home/ });
    await expect(home).toBeVisible();
    // Typing goes on in the address bar while the suggestions show.
    await expect(address).toBeFocused();
    const options = await list.getByRole('option').allTextContents();
    const place = options.findIndex((text) => text.includes('Fixture home'));
    for (let step = 0; step <= place; step += 1) await address.press('ArrowDown');
    await expect(home).toHaveAttribute('aria-selected', 'true');
    await address.press('Enter');
    await expect(list).toBeHidden();
    await expect(shell.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute(
      'title',
      'Fixture home',
    );
    await expect(shell.getByRole('tab')).toHaveCount(2);
    // An open tab, clicked, becomes the active tab.
    await address.click();
    await address.pressSequentially('fixture second');
    const tab = list.getByRole('option', { name: /Fixture second.*Switch to this tab/ });
    await tab.click();
    await expect(shell.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute(
      'title',
      'Fixture second',
    );
    await expect(shell.getByRole('tab')).toHaveCount(2);
    // Escape closes the suggestions first and keeps what was typed.
    await address.click();
    await address.pressSequentially('fixture');
    await expect(list).toBeVisible();
    await address.press('Escape');
    await expect(list).toBeHidden();
    await expect(address).toHaveValue('fixture');
  } finally {
    await browser.close();
  }
});

/**
 * Leaves the second page in the history, with its title, opens the first page in the first tab
 * and returns the addresses of both.
 */
async function visitSecondPage(browser: Browser): Promise<{ first: string; second: string }> {
  const active = browser.shell.locator('[role="tab"][aria-selected="true"]');
  const second = `${server.origin}/second.html`;
  await open(browser, second);
  await waitForPage(browser, (url) => url.endsWith('/second.html'));
  await expect(active).toHaveAttribute('title', 'Fixture second');
  return { first: await openFirstPage(browser), second };
}

test('opens a suggestion chosen with Enter right after a click on New tab in the new tab', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const { first, second } = await visitSecondPage(browser);
    // The suggestion is chosen before the shell knows of the new tab and before the browser
    // answered.
    await delayShellState(browser, 1500);
    await delayNewTabAnswer(browser, 3000);
    await shell.getByRole('button', { name: 'New tab' }).click();
    await address.pressSequentially('fixture second');
    const overlay = await overlayPage(browser);
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    const visited = list.getByRole('option', { name: /Fixture second/ });
    await expect(visited).toBeVisible();
    const options = await list.getByRole('option').allTextContents();
    const place = options.findIndex((text) => text.includes('Fixture second'));
    for (let step = 0; step <= place; step += 1) await address.press('ArrowDown');
    await expect(visited).toHaveAttribute('aria-selected', 'true');
    await address.press('Enter');
    await expect(list).toBeHidden();
    await expect.poll(() => tabUrls(browser)).toEqual([first, second]);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(second);
    // The address bar left the page that the suggestion opened, and stays out of its way when
    // the new tab shows.
    await expect(address).not.toBeFocused();
    // The tab that was active before kept its page and its address.
    await tabs.nth(0).click();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(first);
  } finally {
    await browser.close();
  }
});

test('keeps the suggestions for what is typed right after a click on New tab when the new tab shows, and opens a clicked one there', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const { first, second } = await visitSecondPage(browser);
    await delayShellState(browser, 2000);
    await shell.getByRole('button', { name: 'New tab' }).click();
    await address.pressSequentially('fixture second');
    const overlay = await overlayPage(browser);
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    const visited = list.getByRole('option', { name: /Fixture second/ });
    await expect(visited).toBeVisible();
    // The new tab shows, and the suggestions for what was typed for it stay: the arrow keys
    // still mark them.
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue('fixture second');
    const options = await list.getByRole('option').allTextContents();
    const place = options.findIndex((text) => text.includes('Fixture second'));
    for (let step = 0; step <= place; step += 1) await address.press('ArrowDown');
    await expect(visited).toHaveAttribute('aria-selected', 'true');
    await visited.click();
    await expect(list).toBeHidden();
    await expect.poll(() => tabUrls(browser)).toEqual([first, second]);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(second);
  } finally {
    await browser.close();
  }
});

test('opens a suggestion clicked right after a click on New tab in the new tab, also before the browser answered', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const { first, second } = await visitSecondPage(browser);
    // The suggestion is clicked before the shell knows of the new tab and before the browser
    // answered.
    await delayShellState(browser, 3000);
    await delayNewTabAnswer(browser, 4000);
    await shell.getByRole('button', { name: 'New tab' }).click();
    await address.pressSequentially('fixture second');
    const overlay = await overlayPage(browser);
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    await list.getByRole('option', { name: /Fixture second/ }).click();
    await expect(list).toBeHidden();
    await expect.poll(() => tabUrls(browser)).toEqual([first, second]);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(second);
    // The address bar left the page that the suggestion opened, and stays out of its way when
    // the new tab shows.
    await expect(address).not.toBeFocused();
  } finally {
    await browser.close();
  }
});

test('keeps what is typed right after a click on New tab when a suggestion chosen before the click opens', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const { second } = await visitSecondPage(browser);
    await address.click();
    await address.pressSequentially('fixture second');
    const overlay = await overlayPage(browser);
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    const visited = list.getByRole('option', { name: /Fixture second/ });
    await expect(visited).toBeVisible();
    const options = await list.getByRole('option').allTextContents();
    const place = options.findIndex((text) => text.includes('Fixture second'));
    for (let step = 0; step <= place; step += 1) await address.press('ArrowDown');
    await expect(visited).toHaveAttribute('aria-selected', 'true');
    // The shell learns that the suggestion opened in the first tab only after the click on New
    // tab and what is typed for the new tab, and of the new tab even later.
    await delayShellCommand(browser, 'omnibox.done', 1000);
    await delayShellState(browser, 2000);
    await address.press('Enter');
    await shell.getByRole('button', { name: 'New tab' }).click();
    await address.fill('typed for the new tab');
    await expect.poll(() => tabUrls(browser)).toEqual([second, 'app://newtab/']);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue('typed for the new tab');
    await expect(address).toBeFocused();
  } finally {
    await browser.close();
  }
});

test('opens a suggestion chosen right after a click on New tab in the new tab, also when another tab comes to the front first', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const { first, second } = await visitSecondPage(browser);
    const [front] = (await shellState(shell)).tabs;
    // Before the shell knows of the new tab or has the browser's answer, the browser shows
    // the first tab again, as when a page brings its tab to the front.
    await delayShellState(browser, 3000);
    await delayNewTabAnswer(browser, 4000);
    await shell.getByRole('button', { name: 'New tab' }).click();
    await expect.poll(async () => (await shellState(shell)).tabs.length).toBe(2);
    await pressNative(browser, 'Tab', ['control']);
    await expect.poll(async () => (await shellState(shell)).activeTabId).toBe(front?.id);
    await address.pressSequentially('fixture second');
    const overlay = await overlayPage(browser);
    const list = overlay.getByRole('listbox', { name: 'Suggestions' });
    const visited = list.getByRole('option', { name: /Fixture second/ });
    await expect(visited).toBeVisible();
    const options = await list.getByRole('option').allTextContents();
    const place = options.findIndex((text) => text.includes('Fixture second'));
    for (let step = 0; step <= place; step += 1) await address.press('ArrowDown');
    await expect(visited).toHaveAttribute('aria-selected', 'true');
    await address.press('Enter');
    // The suggestion loads in the new tab, as what is typed and entered would; the tab in front
    // keeps its page.
    await expect.poll(() => tabUrls(browser)).toEqual([first, second]);
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(first);
    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue(second);
  } finally {
    await browser.close();
  }
});

test('keeps what is typed right after a click on New tab when what was typed before the click opens in its own tab', async () => {
  const browser = await launch();
  try {
    const shell = browser.shell;
    const address = shell.getByRole('textbox', { name: 'Address and search bar' });
    const tabs = shell.getByRole('tab');
    const { second } = await visitSecondPage(browser);
    await address.click();
    await address.pressSequentially(second);
    const overlay = await overlayPage(browser);
    const entered = overlay
      .getByRole('listbox', { name: 'Suggestions' })
      .getByRole('option')
      .first();
    await expect(entered).toBeVisible();
    await address.press('ArrowDown');
    await expect(entered).toHaveAttribute('aria-selected', 'true');
    // Enter finds no marked suggestion, and the shell learns so only after the click on New tab
    // and what is typed for the new tab, and of the new tab even later.
    await loseMarkedSuggestion(browser, 1000);
    await delayShellState(browser, 2000);
    await address.press('Enter');
    await shell.getByRole('button', { name: 'New tab' }).click();
    await address.fill('typed for the new tab');
    // What was typed in the first tab loads there; the new tab keeps what was typed for it.
    await expect.poll(() => tabUrls(browser)).toEqual([second, 'app://newtab/']);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(address).toHaveValue('typed for the new tab');
    await expect(address).toBeFocused();
  } finally {
    await browser.close();
  }
});

test('quits as after any test when a state held back for the shell is due after the shell closed', async () => {
  const browser = await launch();
  try {
    const [first] = await browser.main.evaluate(({ BaseWindow }) =>
      BaseWindow.getAllWindows().map((window) => window.id),
    );
    // The shell of the first window learns of its new tab only after the window closed, as a
    // shell can while the browser quits; a second window keeps the browser running till then.
    await delayShellState(browser, 2000);
    await browser.shell.getByRole('button', { name: 'New tab' }).click();
    await pressNative(browser, 'N', ['primary']);
    await expect
      .poll(() => browser.main.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length))
      .toBe(2);
    await browser.main.evaluate(async ({ BaseWindow }, id) => {
      const window = BaseWindow.fromId(id ?? 0);
      if (window === null) throw new Error('The first window is missing');
      await new Promise<void>((done) => {
        window.once('closed', () => done());
        window.close();
      });
    }, first);
    // The held state is due by now.
    await new Promise((done) => setTimeout(done, 2000));
  } finally {
    await browser.close();
  }
});

test.describe('addresses that open directly', () => {
  let folder = '';
  let local = '';
  let links = '';
  test.beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'astela-local-'));
    mkdirSync(join(folder, 'my files'));
    local = join(folder, 'my files', 'local page.html');
    writeFileSync(
      local,
      '<!doctype html><title>Local page</title><!-- local source marker --><h1>Local heading</h1>',
    );
    links = join(folder, 'my files', 'links.html');
    writeFileSync(
      links,
      '<!doctype html><title>Local links</title><a href="local%20page.html">Open the other file</a>',
    );
  });
  test.afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  test('opens a typed path or file address as a local file, not as a search', async () => {
    test.skip(process.platform === 'win32', 'The path is typed in the form of this system');
    const browser = await launch();
    try {
      const active = browser.shell.locator('[role="tab"][aria-selected="true"]');
      await open(browser, local);
      const page = await waitForPage(browser, (url) => url.startsWith('file:'));
      expect(page.url()).toBe(pathToFileURL(local).href);
      await expect(page.getByRole('heading', { name: 'Local heading' })).toBeVisible();
      await expect(active).toHaveAttribute('title', 'Local page');
      // A file address that people type opens as well.
      await open(browser, `${server.origin}/second.html`);
      await waitForPage(browser, (url) => url.endsWith('/second.html'));
      await open(browser, pathToFileURL(local).href);
      await expect(active).toHaveAttribute('title', 'Local page');
    } finally {
      await browser.close();
    }
  });

  test('shows the source of a page for view-source:', async () => {
    const browser = await launch();
    try {
      const active = browser.shell.locator('[role="tab"][aria-selected="true"]');
      const tabUrl = async (): Promise<string | undefined> => {
        const state = await shellState(browser.shell);
        return state.tabs.find((tab) => tab.id === state.activeTabId)?.url;
      };
      await open(browser, `view-source:${pathToFileURL(local).href}`);
      await expect.poll(tabUrl).toBe(`view-source:${pathToFileURL(local).href}`);
      // The page shows the text of the file, not its heading.
      const file = await waitForPage(browser, (url) => url.startsWith('file:'));
      await expect(file.locator('body')).toContainText('local source marker');
      await expect(file.getByRole('heading', { name: 'Local heading' })).toHaveCount(0);
      await open(browser, `view-source:${server.origin}/file-link.html`);
      await expect.poll(tabUrl).toBe(`view-source:${server.origin}/file-link.html`);
      const web = await waitForPage(browser, (url) => url.endsWith('/file-link.html'));
      await expect(web.locator('body')).toContainText('fixture source marker');
      await expect(web.getByRole('heading', { name: 'Links to local files' })).toHaveCount(0);
      await expect(active).toBeVisible();
      // Back from one of the browser's own pages shows the source again, not its page.
      await open(browser, 'app://settings');
      await waitForPage(browser, (url) => url.startsWith('app://settings'));
      await browser.shell.getByRole('button', { name: 'Back' }).click();
      await expect.poll(tabUrl).toBe(`view-source:${server.origin}/file-link.html`);
      const again = await waitForPage(browser, (url) => url.endsWith('/file-link.html'));
      await expect(again.locator('body')).toContainText('fixture source marker');
      await expect(again.getByRole('heading', { name: 'Links to local files' })).toHaveCount(0);
    } finally {
      await browser.close();
    }
  });

  test.describe('names of the pages of the browser', () => {
    for (const [typed, page] of [
      ['chrome://settings', 'app://settings'],
      ['about:history', 'app://history'],
      ['chrome://bookmarks', 'app://bookmarks'],
      ['about:newtab', 'app://newtab'],
      ['about:unknown-page', 'app://newtab'],
    ] as const) {
      test(`opens ${typed} as ${page}`, async () => {
        const browser = await launch();
        try {
          await open(browser, `${server.origin}/second.html`);
          await waitForPage(browser, (url) => url.endsWith('/second.html'));
          await open(browser, typed);
          await waitForPage(browser, (url) => url.startsWith(page));
          await expect
            .poll(async () => (await shellState(browser.shell)).tabs.map((tab) => tab.url))
            .toContainEqual(expect.stringMatching(new RegExp(`^${page}/`)));
        } finally {
          await browser.close();
        }
      });
    }
  });

  test('does not search for these addresses', async () => {
    const browser = await launch();
    try {
      await open(browser, 'chrome://settings');
      await waitForPage(browser, (url) => url.startsWith('app://settings'));
      const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
      await address.fill('about:history');
      const overlay = await overlayPage(browser);
      const list = overlay.getByRole('listbox', { name: 'Suggestions' });
      await expect(list.getByRole('option').first()).toContainText('app://history/');
      await expect(list.getByRole('option', { name: /Search/ })).toHaveCount(0);
    } finally {
      await browser.close();
    }
  });

  test('keeps links and scripts of a web page from opening local files', async () => {
    const browser = await launch();
    try {
      await open(
        browser,
        `${server.origin}/file-link.html#${encodeURIComponent(pathToFileURL(local).href)}`,
      );
      const page = await waitForPage(
        browser,
        (url) => url.endsWith('/file-link.html') || url.includes('/file-link.html#'),
      );
      const localPages = (): string[] =>
        browser.cdp
          .contexts()
          .flatMap((context) => context.pages())
          .map((p) => p.url())
          .filter((url) => url.startsWith('file:'));
      await page.getByRole('link', { name: 'Open the local file' }).click();
      await page.waitForTimeout(1000);
      expect(page.url()).toContain('/file-link.html');
      await page.getByRole('button', { name: /with a script/ }).click();
      await page.waitForTimeout(1000);
      expect(page.url()).toContain('/file-link.html');
      expect(localPages()).toEqual([]);
      // The guards of the browser stop them too, and let the page go to other web pages.
      const web = `${server.origin}/file-link.html`;
      const stopped = [true, true, true];
      expect(await stoppedNavigations(browser, web, pathToFileURL(local).href)).toEqual(stopped);
      expect(await stoppedNavigations(browser, web, `view-source:${web}`)).toEqual(stopped);
      expect(await stoppedNavigations(browser, web, `${server.origin}/second.html`)).toEqual([
        false,
        false,
        false,
      ]);
    } finally {
      await browser.close();
    }
  });

  test('lets a local file open another local file, but not a page source', async () => {
    const browser = await launch();
    try {
      const from = pathToFileURL(links).href;
      const to = pathToFileURL(local).href;
      await open(browser, from);
      const page = await waitForPage(browser, (url) => url === from);
      expect(await stoppedNavigations(browser, from, to)).toEqual([false, false, false]);
      expect(await stoppedNavigations(browser, from, `view-source:${to}`)).toEqual([
        true,
        true,
        true,
      ]);
      // A link of the file opens the other file in its tab.
      await page.getByRole('link', { name: 'Open the other file' }).click();
      await expect(page.getByRole('heading', { name: 'Local heading' })).toBeVisible();
      expect(page.url()).toBe(to);
    } finally {
      await browser.close();
    }
  });
});
