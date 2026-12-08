import { expect, test, type Page } from '@playwright/test';
import type * as Electron from 'electron';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  FixtureServer,
  focusPage,
  launch,
  overlayPage,
  pressNative,
  removeAfterExit,
  shellState,
  tabViews,
  waitForPage,
  type Browser,
} from './harness.ts';

const server = new FixtureServer();
const mac = process.platform === 'darwin';

test.beforeAll(async () => {
  await server.start();
});
test.afterAll(async () => {
  await server.stop();
});

async function open(
  browser: Browser,
  url: string,
  addressName = 'Address and search bar',
): Promise<Page> {
  const address = browser.shell.getByRole('textbox', { name: addressName });
  await address.fill(url);
  await address.press('Enter');
  const page = await waitForPage(browser, (current) => current === url);
  // The page gets the focus once it shows; keys reach only the view that has the focus.
  await expect
    .poll(() =>
      browser.main.evaluate(
        ({ webContents }, shown) =>
          webContents
            .getAllWebContents()
            .some((contents) => contents.getURL() === shown && contents.isFocused()),
        url,
      ),
    )
    .toBe(true);
  return page;
}

/** Presses a key in the page, where the browser sees it before the page does. */
async function pressInPage(
  browser: Browser,
  key: string,
  modifiers: Parameters<typeof pressNative>[2] = [],
): Promise<void> {
  await pressNative(browser, key, modifiers, server.origin);
}

/** What the tests do with the web contents of a page in the browser process. */
type ContentsTask =
  | 'zoomIn'
  | 'mockPrint'
  | 'pageText'
  | 'devToolsOpened'
  | 'pdfViewer'
  | 'loading'
  | 'failSave'
  | 'recordFind';

/**
 * Works with the web contents of the page at a URL in the browser process.
 * @returns What the task finds out; nothing while no page has the URL.
 */
function withContents(browser: Browser, url: string, task: ContentsTask): Promise<unknown> {
  return browser.main.evaluate(
    ({ webContents }, { address, wanted }) => {
      const contents = webContents.getAllWebContents().find((c) => c.getURL() === address);
      if (contents === undefined) return undefined;
      if (wanted === 'zoomIn') {
        // As Ctrl and the mouse wheel do.
        contents.emit('zoom-changed', {}, 'in');
      } else if (wanted === 'mockPrint') {
        // Printing opens the system's dialog; the test only sees that the page asked for it.
        Reflect.set(globalThis, 'printed', 0);
        contents.print = () => {
          Reflect.set(globalThis, 'printed', Number(Reflect.get(globalThis, 'printed')) + 1);
        };
      } else if (wanted === 'pageText') {
        return contents.executeJavaScript('document.body.innerText');
      } else if (wanted === 'devToolsOpened') {
        return contents.isDevToolsOpened();
      } else if (wanted === 'loading') {
        return contents.isLoading();
      } else if (wanted === 'failSave') {
        // As when the page changes while it is saved, such as when it loads again.
        contents.savePage = () => Promise.reject(new Error('Failed to save the page.'));
      } else if (wanted === 'recordFind') {
        // What the browser asks of Chromium's search in the page.
        const finds: unknown[] = [];
        Reflect.set(globalThis, 'finds', finds);
        const find = contents.findInPage.bind(contents);
        contents.findInPage = (text, options) => {
          finds.push({ text, ...options });
          return find(text, options);
        };
      } else {
        // Chromium's PDF viewer is an extension frame inside the tab's page.
        return contents.mainFrame.framesInSubtree.some((frame) =>
          frame.url.startsWith('chrome-extension://'),
        );
      }
      return undefined;
    },
    { address: url, wanted: task },
  );
}

test('finds text in the page and steps through the matches', async () => {
  const browser = await launch();
  try {
    const url = `${server.origin}/find.html`;
    await open(browser, url);
    await pressInPage(browser, 'F', ['primary']);
    const find = browser.shell.getByRole('search', { name: 'Find in page' });
    const field = find.getByRole('searchbox', { name: 'Find in page' });
    await expect(field).toBeFocused();
    // Enter right after the typing goes to the next match of what was typed.
    await field.fill('apple');
    await field.press('Enter');
    await expect(find).toContainText('2 of 3');
    await field.press('Shift+Enter');
    await expect(find).toContainText('1 of 3');
    await find.getByRole('button', { name: 'Next match' }).click();
    await expect(find).toContainText('2 of 3');
    // The keys for the next match work while the page has the focus, too.
    await pressInPage(browser, mac ? 'G' : 'F3', mac ? ['primary'] : []);
    await expect(find).toContainText('3 of 3');
    await field.fill('kiwi');
    await expect(find).toContainText('No matches');
    await field.fill('pie');
    await expect(find).toContainText('1 of 1');
    await field.press('Escape');
    await expect(find).toBeHidden();
    expect((await shellState(browser.shell)).find).toBe(null);
    // The bar opens again with the text of the last search and looks for it again.
    await pressInPage(browser, 'F', ['primary']);
    await expect(field).toHaveValue('pie');
    await expect(find).toContainText('1 of 1');
  } finally {
    await browser.close();
  }
});

test('starts a new search for new text and goes on with it for the next match', async () => {
  const browser = await launch();
  try {
    const url = `${server.origin}/find.html`;
    await open(browser, url);
    await withContents(browser, url, 'recordFind');
    await pressInPage(browser, 'F', ['primary']);
    const find = browser.shell.getByRole('search', { name: 'Find in page' });
    const field = find.getByRole('searchbox', { name: 'Find in page' });
    await expect(field).toBeFocused();
    await field.fill('apple');
    await expect(find).toContainText('1 of 3');
    await field.press('Enter');
    await expect(find).toContainText('2 of 3');
    // Electron's findNext begins a new search; a step that began one would start from the top
    // again when the search of the text was not done yet.
    expect(await browser.main.evaluate(() => Reflect.get(globalThis, 'finds'))).toEqual([
      { text: 'apple', forward: true, findNext: true },
      { text: 'apple', forward: true, findNext: false },
    ]);
  } finally {
    await browser.close();
  }
});

test('closes the find bar with the tab whose page it searches', async () => {
  // Of the start pages, only the first loads at once; the others load when they show.
  const first = `${server.origin}/find.html`;
  const pages = [first, `${server.origin}/second.html`, `${server.origin}/index.html`];
  const browser = await launch([], {
    settings: { 'startup.page': 'pages', 'startup.urls': pages },
  });
  try {
    const find = browser.shell.getByRole('search', { name: 'Find in page' });
    const field = find.getByRole('searchbox', { name: 'Find in page' });
    const tabs = browser.shell.getByRole('tab');
    const page = await waitForPage(browser, (url) => url === first);
    await expect(page.locator('body')).toContainText('Apple pie.');
    await pressNative(browser, 'F', ['primary']);
    await expect(field).toBeFocused();
    await field.fill('apple');
    await expect(find).toContainText('1 of 3');
    // Closing the tab shows the second one; the third has not loaded yet.
    await pressNative(browser, 'W', ['primary']);
    await expect(tabs).toHaveCount(2);
    await expect(find).toBeHidden();
    expect((await shellState(browser.shell)).find).toBe(null);
    // The same when the tab that shows next is the last one of the window.
    await open(browser, first);
    await pressNative(browser, 'F', ['primary']);
    await expect(field).toHaveValue('apple');
    await expect(find).toContainText('1 of 3');
    await pressNative(browser, 'W', ['primary']);
    await expect(tabs).toHaveCount(1);
    await expect(find).toBeHidden();
    expect((await shellState(browser.shell)).find).toBe(null);
  } finally {
    await browser.close();
  }
});

test('shows the zoom of a site in every tab of the site', async () => {
  const browser = await launch();
  try {
    await open(browser, `${server.origin}/find.html`);
    await pressNative(browser, 'T', ['primary']);
    await expect(browser.shell.getByRole('tab')).toHaveCount(2);
    await open(browser, `${server.origin}/second.html`);
    // The first tab zooms its site, which the second tab shows too.
    await withContents(browser, `${server.origin}/find.html`, 'zoomIn');
    await expect
      .poll(async () => (await shellState(browser.shell)).tabs.map((tab) => tab.zoom))
      .toEqual([1.1, 1.1]);
    await expect(browser.shell.getByRole('button', { name: /^Zoom 110\s?%/ })).toBeVisible();
  } finally {
    await browser.close();
  }
});

test('zooms a site in and out, shows its zoom and keeps it for the next start', async () => {
  const browser = await launch();
  const { profile } = browser;
  const url = `${server.origin}/find.html`;
  try {
    try {
      const page = await open(browser, url);
      await pressInPage(browser, '=', ['primary']);
      const zoom = browser.shell.getByRole('button', { name: /^Zoom 110\s?%/ });
      await expect(zoom).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.devicePixelRatio)).toBeCloseTo(1.1, 2);
      await pressInPage(browser, '-', ['primary']);
      await pressInPage(browser, '-', ['primary']);
      await expect(browser.shell.getByRole('button', { name: /^Zoom 90\s?%/ })).toBeVisible();
      // Ctrl and the mouse wheel zoom in steps, too.
      await withContents(browser, url, 'zoomIn');
      await expect(browser.shell.getByRole('button', { name: /^Zoom/ })).toBeHidden();
      await withContents(browser, url, 'zoomIn');
      await expect(zoom).toBeVisible();
    } finally {
      await browser.close({ keepProfile: true });
    }
    const again = await launch([], { profile });
    try {
      const reopened = await open(again, url);
      // The restored tab may still load the page when the address opens it once more.
      const ratio = (): Promise<number> =>
        reopened.evaluate(() => window.devicePixelRatio).catch(() => Number.NaN);
      const zoom = again.shell.getByRole('button', { name: /^Zoom 110\s?%/ });
      await expect(zoom).toBeVisible();
      await expect.poll(ratio).toBeCloseTo(1.1, 2);
      await zoom.click();
      await expect(again.shell.getByRole('button', { name: /^Zoom/ })).toBeHidden();
      await expect.poll(ratio).toBe(1);
    } finally {
      await again.close();
    }
  } finally {
    removeAfterExit(profile);
  }
});

test('gives the shell back when another tab shows or the tab in full screen closes', async () => {
  const browser = await launch();
  try {
    const second = `${server.origin}/second.html`;
    const find = `${server.origin}/find.html`;
    await open(browser, second);
    await pressNative(browser, 'T', ['primary']);
    await expect(browser.shell.getByRole('tab')).toHaveCount(2);
    const page = await open(browser, find);
    // The top of the view of a tab's page, found by its address, while the window shows it.
    const topOf = async (url: string): Promise<number | undefined> =>
      (await tabViews(browser)).find((view) => view.url === url)?.bounds.y;
    const top = await topOf(find);
    expect(top).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Full screen' }).click();
    await expect.poll(() => topOf(find)).toBe(0);
    // The other tab is not in full screen, so the shell shows above it.
    await pressNative(browser, 'Tab', ['control']);
    await expect.poll(() => topOf(second)).toBe(top);
    await pressNative(browser, 'Tab', ['control']);
    await expect.poll(() => topOf(find)).toBe(0);
    // Closing the tab in full screen ends it.
    await pressNative(browser, 'W', ['primary']);
    await expect(browser.shell.getByRole('tab')).toHaveCount(1);
    await expect.poll(() => topOf(second)).toBe(top);
    expect(
      await browser.main.evaluate(({ BaseWindow }) =>
        BaseWindow.getAllWindows()[0]?.isFullScreen(),
      ),
    ).toBe(false);
  } finally {
    await browser.close();
  }
});

test('lets a page show an element in full screen, over the whole window', async () => {
  const browser = await launch();
  try {
    const url = `${server.origin}/find.html`;
    const page = await open(browser, url);
    const pageBounds = async (): Promise<{ y: number; height: number } | undefined> =>
      (await tabViews(browser)).find((view) => view.url === url)?.bounds;
    const before = await pageBounds();
    expect(before?.y).toBeGreaterThan(0);
    // On macOS, the window covers the screen without a space of its own.
    const windowFullScreen = (): Promise<boolean | undefined> =>
      browser.main.evaluate(({ BaseWindow }) => {
        const window = BaseWindow.getAllWindows()[0];
        return process.platform === 'darwin'
          ? window?.isSimpleFullScreen()
          : window?.isFullScreen();
      });
    // The window learns of the change before the page does, and the other way round; the
    // window takes the whole screen while the page shows an element in full screen.
    const enter = async (): Promise<void> => {
      await page.getByRole('button', { name: 'Full screen' }).click();
      await expect.poll(async () => (await pageBounds())?.y).toBe(0);
      await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('player');
      await expect.poll(windowFullScreen).toBe(true);
    };
    const left = async (): Promise<void> => {
      await expect.poll(async () => (await pageBounds())?.y).toBe(before?.y);
      await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
      await expect.poll(windowFullScreen).toBe(false);
    };
    await enter();
    // Escape ends it, as the page's own controls do.
    await pressInPage(browser, 'Escape');
    await left();
    await enter();
    await page.evaluate(() => document.exitFullscreen());
    await left();
  } finally {
    await browser.close();
  }
});

test('shows an element of a page that another page opened in full screen as for other pages, which the session does not keep', async () => {
  const browser = await launch();
  const { profile } = browser;
  const url = `${server.origin}/find.html`;
  try {
    try {
      const opener = await open(browser, `${server.origin}/opener.html`);
      // The page opens in a tab of its own, as from a link with target="_blank", after a click:
      // the browser blocks the windows that no click opened.
      await opener.evaluate((address) => {
        const button = document.createElement('button');
        button.textContent = 'Open a window';
        button.addEventListener('click', () => void window.open(address));
        document.body.append(button);
      }, url);
      await opener.getByRole('button', { name: 'Open a window' }).click();
      const page = await waitForPage(browser, (address) => address === url);
      await page.getByRole('button', { name: 'Full screen' }).click();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('player');
      // The window takes the whole screen; on macOS, it covers the screen without a space of
      // its own, as for other pages. Elsewhere, Electron knows only the full screen of the
      // system.
      await expect
        .poll(() =>
          browser.main.evaluate(({ BaseWindow }) => {
            const window = BaseWindow.getAllWindows()[0];
            return process.platform === 'darwin'
              ? { simple: window?.isSimpleFullScreen(), system: window?.isFullScreen() }
              : { system: window?.isFullScreen() };
          }),
        )
        .toEqual(mac ? { simple: true, system: false } : { system: true });
    } finally {
      await browser.close({ keepProfile: true });
    }
    // The browser quit while the page showed the element in full screen: the window comes back
    // as it was before.
    const session = JSON.parse(readFileSync(join(profile, 'data', 'session.json'), 'utf8')) as {
      windows: { fullScreen?: boolean }[];
    };
    expect(session.windows[0]?.fullScreen ?? false).toBe(false);
  } finally {
    removeAfterExit(profile);
  }
});

test('puts the window back where people moved it, and maximized when it was, once a page leaves full screen', async () => {
  test.skip(
    !mac,
    "Only on macOS is the full screen of a page the browser's own, which Electron ends where it last put the window itself; on Windows and Linux, it is the system's",
  );
  const browser = await launch();
  try {
    const page = await open(browser, `${server.origin}/find.html`);
    const place = (): Promise<
      { bounds: Electron.Rectangle; normal: Electron.Rectangle; maximized: boolean } | undefined
    > =>
      browser.main.evaluate(({ BaseWindow }) => {
        const window = BaseWindow.getAllWindows()[0];
        return window === undefined
          ? undefined
          : {
              bounds: window.getBounds(),
              normal: window.getNormalBounds(),
              maximized: window.isMaximized(),
            };
      });
    const simpleFullScreen = (): Promise<boolean | undefined> =>
      browser.main.evaluate(({ BaseWindow }) =>
        BaseWindow.getAllWindows()[0]?.isSimpleFullScreen(),
      );
    const showAndLeave = async (): Promise<void> => {
      await page.getByRole('button', { name: 'Full screen' }).click();
      await expect.poll(simpleFullScreen).toBe(true);
      await page.evaluate(() => document.exitFullscreen());
      await expect.poll(simpleFullScreen).toBe(false);
    };
    // People move the window: center() moves it as a drag does, of which Electron takes no note.
    const given = { x: 40, y: 60, width: 800, height: 500 };
    await browser.main.evaluate(({ BaseWindow }, wanted) => {
      BaseWindow.getAllWindows()[0]?.setBounds(wanted);
    }, given);
    await expect.poll(async () => (await place())?.bounds).toEqual(given);
    await browser.main.evaluate(({ BaseWindow }) => {
      BaseWindow.getAllWindows()[0]?.center();
    });
    const moved = (await place())?.bounds;
    expect(moved).not.toEqual(given);
    await showAndLeave();
    await expect.poll(async () => (await place())?.bounds).toEqual(moved);
    // A maximized window is maximized again, and goes back where people moved it once it is no
    // longer maximized.
    await browser.main.evaluate(({ BaseWindow }) => {
      BaseWindow.getAllWindows()[0]?.maximize();
    });
    await expect.poll(async () => (await place())?.maximized).toBe(true);
    await showAndLeave();
    await expect.poll(place).toMatchObject({ maximized: true, normal: moved });
  } finally {
    await browser.close();
  }
});

test('names the site and the way out when a page takes the screen or the pointer', async () => {
  const browser = await launch();
  try {
    const page = await open(browser, `${server.origin}/notices.html`);
    const host = new URL(server.origin).host;
    const fullScreen = page.getByRole('button', { name: 'Full screen' });
    await fullScreen.click();
    const notice = (await overlayPage(browser)).getByRole('status');
    await expect(notice).toHaveText(`${host} is now full screen – Press Esc to exit`);
    const shown = Date.now();
    // The notice shows for a moment, without the focus, which stays with the page.
    await expect(notice).toBeHidden({ timeout: 8000 });
    expect(Date.now() - shown).toBeGreaterThan(3000);
    await pressInPage(browser, 'Escape');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    // It goes with full screen.
    await fullScreen.click();
    await expect(notice).toBeVisible();
    await pressInPage(browser, 'Escape');
    await expect(notice).toBeHidden({ timeout: 1500 });
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    // A page that takes the mouse pointer says how to get it back. It takes the pointer only
    // while it has the focus, which a person's click into it gives and the clicks of a test do
    // not; on macOS, the window can come out of full screen without any view of it focused.
    await focusPage(browser, page);
    await page.getByRole('button', { name: 'Lock the pointer' }).click();
    await expect(notice).toHaveText(`${host} – Press Esc to show your cursor`);
    await expect.poll(() => page.evaluate(() => document.pointerLockElement?.id)).toBe('player');
  } finally {
    await browser.close();
  }
});

test('keeps a question of a site in place of the notice, which follows once it has an answer', async () => {
  const browser = await launch();
  try {
    const url = `${server.origin}/notices.html`;
    const page = await open(browser, url);
    const host = new URL(server.origin).host;
    // The window is in full screen already, so the page's full screen does not resize it.
    await browser.main.evaluate(({ BaseWindow }) =>
      BaseWindow.getAllWindows()[0]?.setFullScreen(true),
    );
    await expect
      .poll(() =>
        browser.main.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isFullScreen()),
      )
      .toBe(true);
    const asked = page.evaluate(() => Notification.requestPermission());
    const overlay = await overlayPage(browser);
    const question = overlay.getByRole('dialog', { name: `${host} wants to` });
    await expect(question).toBeVisible();
    // The page takes the screen while the question is open, as a click a moment before lets it.
    await browser.main.evaluate(
      ({ webContents }, address) =>
        webContents
          .getAllWebContents()
          .find((contents) => contents.getURL() === address)
          ?.executeJavaScript("document.getElementById('player').requestFullscreen()", true),
      url,
    );
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('player');
    await new Promise((done) => setTimeout(done, 500));
    await expect(question).toBeVisible();
    await expect(overlay.getByRole('status')).toHaveCount(0);
    await question.getByRole('button', { name: 'Block' }).click();
    expect(await asked).toBe('denied');
    await expect(overlay.getByRole('status')).toHaveText(
      `${host} is now full screen – Press Esc to exit`,
    );
  } finally {
    await browser.close();
  }
});

/** The part of the window that the overlay takes, and the box of its notice in that part. */
async function noticeArea(
  browser: Browser,
  overlay: Page,
): Promise<{ readonly view: Electron.Rectangle; readonly notice: Electron.Rectangle | null }> {
  const view = await browser.main.evaluate(({ BaseWindow }) => {
    const views = BaseWindow.getAllWindows()[0]?.contentView.children ?? [];
    const found = views.find(
      (child) =>
        'webContents' in child &&
        (child as Electron.WebContentsView).webContents.getURL().startsWith('app://overlay'),
    );
    return found?.getBounds() ?? { x: 0, y: 0, width: 0, height: 0 };
  });
  return { view, notice: await overlay.getByRole('status').boundingBox() };
}

/** The address of the page that has the focus, which keys reach. */
function focusedAddress(browser: Browser): Promise<string | undefined> {
  return browser.main.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL());
}

test('shows all of a notice in its own small part, with a long site shortened, and leaves the focus and Escape to the page', async () => {
  // A long host whose first labels anyone who owns the site can choose; names below
  // localhost lead to this computer.
  const long = `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(40)}.localhost`;
  const url = `${server.origin.replace('127.0.0.1', long)}/notices.html`;
  // German with the largest text needs three lines for the notice, more than fit before.
  const browser = await launch(['--lang=de'], { settings: { 'appearance.textSize': 'larger' } });
  try {
    const page = await open(browser, url, 'Adress- und Suchleiste');
    await page.getByRole('button', { name: 'Full screen' }).click();
    const overlay = await overlayPage(browser);
    const notice = overlay.getByRole('status');
    const site = `…${new URL(url).host.slice(-59)}`;
    await expect(notice).toHaveText(
      `${site} wird jetzt im Vollbild angezeigt – Drücke Esc zum Beenden`,
    );
    // The text, which ends with the way out, shows in full, and the notice's part of the
    // window is not much bigger than the notice, so the page keeps the clicks next to it.
    await expect
      .poll(async () => {
        const { view, notice: box } = await noticeArea(browser, overlay);
        return (
          box !== null &&
          box.y + box.height <= view.height &&
          box.x >= 0 &&
          box.x + box.width <= view.width &&
          view.width <= box.width + 64 &&
          view.height <= box.y + box.height + 32
        );
      })
      .toBe(true);
    // A click on the notice gives the focus back to the page, so Escape still ends full screen.
    await browser.main.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith('app://overlay'))
        ?.focus(),
    );
    await expect.poll(() => focusedAddress(browser)).toBe(url);
    await browser.main.evaluate(({ webContents }) => {
      const focused = webContents.getFocusedWebContents();
      focused?.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      focused?.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    });
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await expect(notice).toBeHidden();
  } finally {
    await browser.close();
  }
});

test('names the site of a page that another page wrote, and only the way out for a page of no site', async () => {
  const browser = await launch();
  try {
    const page = await open(browser, `${server.origin}/notices.html`);
    const host = new URL(server.origin).host;
    // A page that a script opened empty and wrote itself belongs to the site of its opener. A
    // click opens it, as the browser blocks the windows that no click opened.
    await page.evaluate(() => {
      const button = document.createElement('button');
      button.textContent = 'Open a written page';
      button.addEventListener('click', () => {
        const written = window.open('about:blank');
        written?.document.write(
          '<button onclick="document.body.requestFullscreen()">Written full screen</button>',
        );
      });
      document.body.append(button);
    });
    await page.getByRole('button', { name: 'Open a written page' }).click();
    await expect(browser.shell.getByRole('tab')).toHaveCount(2);
    const written = await waitForPage(browser, (address) => address === 'about:blank');
    await written.getByRole('button', { name: 'Written full screen' }).click();
    const overlay = await overlayPage(browser);
    await expect(overlay.getByRole('status')).toHaveText(
      `${host} is now full screen – Press Esc to exit`,
    );
    await expect.poll(() => written.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    await written.evaluate(() => document.exitFullscreen());
    await expect(overlay.getByRole('status')).toBeHidden();
    // A page whose origin names no site, such as one of a data address, says how to leave.
    await browser.main.evaluate(async ({ webContents }) => {
      const blank = webContents.getAllWebContents().find((c) => c.getURL() === 'about:blank');
      await blank?.loadURL('data:text/html,<p id="opaque">No site</p>');
      await blank?.executeJavaScript('document.body.requestFullscreen()', true);
    });
    await expect(overlay.getByRole('status')).toHaveText(
      'This page is now full screen – Press Esc to exit',
    );
  } finally {
    await browser.close();
  }
});

test('reloads without the cache, prints, saves and shows the source of a page', async () => {
  const browser = await launch();
  const folder = mkdtempSync(join(tmpdir(), 'saved-page-'));
  try {
    const url = `${server.origin}/find.html`;
    await open(browser, url);
    const reloads = (): number =>
      server.requests.filter(
        (request) =>
          request.path === '/find.html' && request.headers['cache-control'] === 'no-cache',
      ).length;
    await pressInPage(browser, 'R', ['primary', 'shift']);
    await expect.poll(reloads).toBe(1);
    // A page that loads again while it is saved is not saved, so the test lets the reload finish
    // first, as it does while a person chooses where to save the page.
    await expect.poll(() => withContents(browser, url, 'loading')).toBe(false);
    await withContents(browser, url, 'mockPrint');
    await pressInPage(browser, 'P', ['primary']);
    await expect
      .poll(() => browser.main.evaluate(() => Reflect.get(globalThis, 'printed')))
      .toBe(1);
    const target = join(folder, 'page.html');
    await browser.main.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: path });
    }, target);
    await pressInPage(browser, 'S', ['primary']);
    await expect.poll(() => existsSync(target)).toBe(true);
    await expect.poll(() => readFileSync(target, 'utf8')).toContain('Banana and apple.');
    await pressInPage(browser, 'U', mac ? ['primary', 'alt'] : ['primary']);
    // The source opens in a tab of its own; the page tools of the browser see its address.
    await expect
      .poll(async () => (await shellState(browser.shell)).tabs.map((tab) => tab.url))
      .toEqual([url, `view-source:${url}`]);
    await expect
      .poll(() => withContents(browser, `view-source:${url}`, 'pageText'))
      .toContain('<title>Fixture find</title>');
  } finally {
    await browser.close();
    removeAfterExit(folder);
  }
});

test('shows the source of a local file, from its keys and from the menu', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'local-source-'));
  const file = join(folder, 'page.html');
  writeFileSync(file, '<title>Local page</title><!-- local source marker --><h1>Local</h1>');
  const url = pathToFileURL(file).href;
  const browser = await launch();
  try {
    await open(browser, url);
    const tabUrls = async (): Promise<string[]> =>
      (await shellState(browser.shell)).tabs.map((tab) => tab.url);
    await pressNative(browser, 'U', mac ? ['primary', 'alt'] : ['primary'], url);
    await expect.poll(tabUrls).toEqual([url, `view-source:${url}`]);
    await expect
      .poll(() => withContents(browser, `view-source:${url}`, 'pageText'))
      .toContain('local source marker');
    // The menu of the tab of the file opens its source as well.
    await browser.shell.getByRole('tab').first().click();
    await expect(browser.shell.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    await browser.shell.getByRole('button', { name: 'Menu', exact: true }).click();
    const overlay = await overlayPage(browser);
    const tools = mac ? 'More Tools' : 'More tools';
    await overlay.getByRole('menuitem', { name: tools, exact: true }).click();
    const item = overlay
      .getByRole('menu', { name: tools, exact: true })
      .getByRole('menuitem', { name: mac ? 'View Source' : 'View source', exact: true });
    await expect(item).not.toHaveAttribute('aria-disabled', 'true');
    await item.click();
    await expect.poll(tabUrls).toEqual([url, `view-source:${url}`, `view-source:${url}`]);
  } finally {
    await browser.close();
    removeAfterExit(folder);
  }
});

/** The size of each page of a PDF file in points, from its media boxes. */
function pdfPages(file: string): { width: number; height: number }[] {
  const text = readFileSync(file, 'latin1');
  const pages = text.split(/\/Type\s*\/Page(?!s)/).slice(1);
  return pages.map((page) => {
    const box = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(
      text.slice(text.indexOf(page) - 400, text.indexOf(page) + page.length),
    );
    return {
      width: Number(box?.[3] ?? 0) - Number(box?.[1] ?? 0),
      height: Number(box?.[4] ?? 0) - Number(box?.[2] ?? 0),
    };
  });
}

test('saves a page as PDF into the downloads folder, on the paper of the region', async () => {
  // A4, 210 × 297 mm, and US Letter, 8.5 × 11 in.
  const a4 = { width: 595, height: 842 };
  const letter = { width: 612, height: 792 };
  const german = { language: 'de', menu: 'Menü', tools: 'Weitere Tools' };
  const english = { language: 'en-US', menu: 'Menu', tools: mac ? 'More Tools' : 'More tools' };
  for (const { language, menu, tools: toolsName, system, paper } of [
    // Without a region of the system, as with LANG=C, the language of the menus decides.
    { ...german, system: 'C.UTF-8', paper: a4 },
    { ...english, system: 'C.UTF-8', paper: letter },
    // The region of the system decides, also where Chromium has no menus in its language and
    // reports English of the United States: British English takes A4, and Canada Letter.
    { ...english, system: 'en_GB.UTF-8', paper: a4 },
    { ...german, system: 'en_CA.UTF-8', paper: letter },
  ]) {
    const itemName = language === 'de' ? 'Als PDF speichern…' : 'Save as PDF…';
    // On Linux, the environment names the locale of the system; macOS and Windows take it from
    // their settings.
    const browser = await launch([`--lang=${language}`], {
      env: { LANG: system, LC_ALL: system },
    });
    const folder = mkdtempSync(join(tmpdir(), 'saved-pdf-'));
    try {
      await browser.main.evaluate(
        ({ app }, downloads) => app.setPath('downloads', downloads),
        folder,
      );
      const url = `${server.origin}/find.html`;
      await open(
        browser,
        url,
        language === 'de' ? 'Adress- und Suchleiste' : 'Address and search bar',
      );
      const target = join(folder, 'saved.pdf');
      await browser.main.evaluate(({ dialog }, path) => {
        const asked: unknown[] = [];
        Reflect.set(globalThis, 'askedToSave', asked);
        dialog.showSaveDialog = (...args: unknown[]) => {
          const options = args.at(-1) as Electron.SaveDialogOptions;
          asked.push({ defaultPath: options.defaultPath, filters: options.filters });
          return Promise.resolve({ canceled: false, filePath: path });
        };
      }, target);
      await browser.shell.getByRole('button', { name: menu, exact: true }).click();
      const overlay = await overlayPage(browser);
      await overlay.getByRole('menuitem', { name: toolsName, exact: true }).click();
      const item = overlay
        .getByRole('menu', { name: toolsName, exact: true })
        .getByRole('menuitem', { name: itemName, exact: true });
      await expect(item).toBeVisible();
      await expect(item).not.toHaveAttribute('aria-disabled', 'true');
      await item.click();
      // The dialog proposes the title of the page as the name, in the downloads folder.
      await expect
        .poll(() => browser.main.evaluate(() => Reflect.get(globalThis, 'askedToSave')))
        .toEqual([
          {
            defaultPath: join(folder, 'Fixture find.pdf'),
            filters: [
              {
                // The file dialogs of macOS name their types in title case.
                name: language === 'de' ? 'PDF-Dokument' : mac ? 'PDF Document' : 'PDF document',
                extensions: ['pdf'],
              },
            ],
          },
        ]);
      await expect.poll(() => existsSync(target)).toBe(true);
      await expect.poll(() => readFileSync(target).subarray(0, 5).toString('latin1')).toBe('%PDF-');
      // One page of the paper, within the rounding of Chromium's points; elsewhere than on
      // Linux, the region of the machine decides between the two.
      const pages = pdfPages(target);
      expect(pages).toHaveLength(1);
      const fits = (size: { width: number; height: number }): boolean =>
        (['width', 'height'] as const).every(
          (side) => Math.abs((pages[0]?.[side] ?? 0) - size[side]) <= 2,
        );
      const reported = await browser.main.evaluate(({ app }) => app.getSystemLocale());
      expect(
        process.platform === 'linux' ? fits(paper) : fits(a4) || fits(letter),
        JSON.stringify({ pages, system: reported }),
      ).toBe(true);
    } finally {
      await browser.close();
      removeAfterExit(folder);
    }
  }
});

test('writes to the log that a page was not saved, instead of failing unnoticed', async () => {
  const browser = await launch();
  try {
    const url = `${server.origin}/find.html`;
    await open(browser, url);
    await browser.main.evaluate(
      ({ dialog }, path) => {
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: path });
        // Promises that fail without a handler, which the browser would only print.
        const unhandled: string[] = [];
        Reflect.set(globalThis, 'unhandled', unhandled);
        process.on('unhandledRejection', (reason) => unhandled.push(String(reason)));
      },
      join(tmpdir(), 'not-saved.html'),
    );
    await withContents(browser, url, 'failSave');
    await pressInPage(browser, 'S', ['primary']);
    const log = join(browser.profile, 'data', 'logs', 'main.log');
    await expect
      .poll(() => (existsSync(log) ? readFileSync(log, 'utf8') : ''))
      .toContain('The page was not saved');
    expect(await browser.main.evaluate(() => Reflect.get(globalThis, 'unhandled'))).toEqual([]);
  } finally {
    await browser.close();
  }
});

test('opens and closes the developer tools of a page', async () => {
  const browser = await launch();
  try {
    const url = `${server.origin}/find.html`;
    const page = await open(browser, url);
    const opened = (): Promise<unknown> => withContents(browser, url, 'devToolsOpened');
    // F12 elsewhere, Command+Option+I on macOS.
    const toggle = (): Promise<void> =>
      mac ? pressInPage(browser, 'I', ['primary', 'alt']) : pressInPage(browser, 'F12');
    await toggle();
    await expect.poll(opened).toBe(true);
    // The window of the developer tools can take the focus, as on Windows, also a moment after
    // the page got it back; the keys of the page reach it once a person is back in the page, so
    // the page takes the focus again until it keeps it.
    await expect
      .poll(() =>
        browser.main.evaluate(({ webContents }, address) => {
          const contents = webContents.getAllWebContents().find((c) => c.getURL() === address);
          if (contents === undefined || contents.isFocused()) return contents !== undefined;
          contents.focus();
          return false;
        }, page.url()),
      )
      .toBe(true);
    await toggle();
    await expect.poll(opened).toBe(false);
  } finally {
    await browser.close();
  }
});

test('shows PDF documents in the tab', async () => {
  const browser = await launch();
  try {
    const url = `${server.origin}/fixture.pdf`;
    await open(browser, url);
    await expect.poll(() => withContents(browser, url, 'pdfViewer')).toBe(true);
  } finally {
    await browser.close();
  }
});

test('gives later pages of an open tab the default zoom that the settings have now', async () => {
  const port = new URL(server.origin).port;
  // Names under .test reach the test's server; zoomed.test was zoomed in an earlier session.
  const browser = await launch(
    ['--host-resolver-rules=MAP *.test 127.0.0.1', '--no-proxy-server'],
    {
      settings: { 'zoom.sites': { 'zoomed.test': 1.5 } },
    },
  );
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    const go = async (url: string): Promise<void> => {
      await address.fill(url);
      await address.press('Enter');
      await waitForPage(browser, (shown) => shown === url);
    };
    const factor = (url: string): Promise<unknown> =>
      browser.main.evaluate(
        ({ webContents }, wanted) =>
          webContents
            .getAllWebContents()
            .find((c) => c.getURL() === wanted)
            ?.getZoomFactor(),
        url,
      );
    await go(`${server.origin}/find.html`);
    await expect.poll(() => factor(`${server.origin}/find.html`)).toBeCloseTo(1);
    // The default zoom changes in another tab while this one stays open.
    await browser.shell.getByRole('button', { name: 'New tab', exact: true }).click();
    await go('app://settings/#zoom.default');
    const settings = await waitForPage(browser, (shown) => shown.startsWith('app://settings'));
    await settings.getByRole('combobox', { name: 'Page zoom' }).selectOption('1.25');
    await browser.shell.getByRole('tab').first().click();
    // What is typed belongs to the tab that the address bar shows, so the switch comes first.
    await expect(browser.shell.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    const fresh = `http://fresh.test:${port}/find.html`;
    await go(fresh);
    await expect.poll(() => factor(fresh)).toBeCloseTo(1.25);
    const zoomed = `http://zoomed.test:${port}/find.html`;
    await go(zoomed);
    await expect.poll(() => factor(zoomed)).toBeCloseTo(1.5);
  } finally {
    await browser.close();
  }
});

test('gives sites without a zoom of their own the default zoom of the settings', async () => {
  const browser = await launch([], { settings: { 'zoom.default': 1.25 } });
  try {
    const url = `${server.origin}/find.html`;
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill(url);
    await address.press('Enter');
    await waitForPage(browser, (shown) => shown === url);
    const factor = (): Promise<unknown> =>
      browser.main.evaluate(
        ({ webContents }, wanted) =>
          webContents
            .getAllWebContents()
            .find((c) => c.getURL() === wanted)
            ?.getZoomFactor(),
        url,
      );
    await expect.poll(factor).toBeCloseTo(1.25);
    const badge = browser.shell.getByRole('button', { name: /^Zoom / });
    await expect(badge).toHaveCount(0);
    await withContents(browser, url, 'zoomIn');
    await expect(
      browser.shell.getByRole('button', { name: /^Zoom 150\s?%, choose for 125\s?%/ }),
    ).toBeVisible();
    await badge.click();
    await expect.poll(factor).toBeCloseTo(1.25);
    await expect(badge).toHaveCount(0);
  } finally {
    await browser.close();
  }
});
