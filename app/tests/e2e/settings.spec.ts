import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  chooseFromMenu,
  FixtureServer,
  launch,
  menuCount,
  menuEntries,
  openBrowserMenu,
  overlayPage,
  pressNative,
  recordMenus,
  shellState,
  waitForPage,
  type Browser,
} from './harness.ts';

let browser: Browser;

test.beforeEach(async () => {
  browser = await launch();
});
test.afterEach(async () => {
  await browser.close();
});

async function openSettings(): Promise<Page> {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill('app://settings');
  await address.press('Enter');
  return waitForPage(browser, (url) => url.startsWith('app://settings'));
}

/**
 * Makes the search for other browsers answer late, as the data service often does on Windows:
 * with two profiles, when the page gets its first wheel turn or after 2 seconds. Until then the
 * import section is empty, so the page ends higher.
 */
function answerImportLate(): Promise<void> {
  return browser.main.evaluate(({ app }) => {
    app.on('web-contents-created', (_event, contents) => {
      let answer: (() => void) | undefined;
      const answered = new Promise<void>((done) => {
        answer = done;
      });
      contents.on('input-event', (_input, input) => {
        if (input.type === 'mouseWheel') answer?.();
      });
      contents.ipc.handle('settings.findBrowsers', async () => {
        setTimeout(() => answer?.(), 2000);
        await answered;
        return {
          enabled: true,
          profiles: [
            { id: 'chromium:a', browser: 'Google Chrome', profile: 'Default', tabs: false },
            { id: 'firefox:b', browser: 'Firefox', profile: 'default-release', tabs: true },
          ],
        };
      });
    });
  });
}

/** A design token as a page computes it. */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

test('changes the appearance at once in every view', async () => {
  const page = await openSettings();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.getByRole('radio', { name: 'Dark', exact: true }).check();
  await expect
    .poll(() => browser.main.evaluate(({ nativeTheme }) => nativeTheme.themeSource))
    .toBe('dark');
  await page.getByRole('radio', { name: 'Green' }).check();
  await expect
    .poll(() => browser.shell.evaluate(token, '--accent-light'))
    .toBe('oklch(54.8% 0.150 150.0)');
  // The density, not the layout of the same name, which sets more.
  await page
    .getByRole('radiogroup', { name: 'Density' })
    .getByRole('radio', { name: 'Compact' })
    .check();
  await expect.poll(() => browser.shell.evaluate(token, '--tab-height')).toBe('32px');
  expect(await page.evaluate(token, '--tab-height')).toBe('32px');
  // The page only reaches its own channels.
  const shellCall = await page.evaluate(() =>
    window.bridge.invoke('shell.getState', {}).then(
      () => 'answered',
      () => 'refused',
    ),
  );
  expect(shellCall).toBe('refused');
});

test('tells whether the browser is the default browser and offers to make it one', async () => {
  const page = await openSettings();
  await expect(page.getByText('Links from other apps open in another browser.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make default' })).toBeVisible();
  expect(await page.evaluate(() => window.bridge.invoke('settings.getDefaultBrowser', {}))).toEqual(
    {
      isDefault: false,
      allowed: true,
      supported: true,
    },
  );
});

test('chooses the search engine of the new tab page and the address bar', async () => {
  const page = await openSettings();
  const engine = page.getByRole('combobox', { name: 'Search engine' });
  await engine.selectOption('google');
  await pressNative(browser, 'T', ['primary']);
  const newTab = await waitForPage(browser, (url) => url.startsWith('app://newtab'));
  await expect(
    newTab.getByRole('searchbox', { name: 'Search with Google or enter address' }),
  ).toBeVisible();
  await engine.selectOption('custom');
  const address = page.getByRole('textbox', { name: /Search address/ });
  await address.fill('http://search.example/?q=%s');
  await address.blur();
  await expect(page.getByRole('alert')).toHaveText('Enter an https address that contains %s.');
  await address.fill('https://search.example/?q=%s');
  await address.blur();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => window.bridge.invoke('settings.getAll', {}))).toMatchObject({
    settings: expect.arrayContaining([
      {
        key: 'search.urlTemplate',
        value: 'https://search.example/?q=%s',
        locked: false,
        changed: true,
        recommended: false,
        restart: false,
      },
    ]),
  });
});

test('opens the settings from the browser menu in place of a new tab page', async () => {
  await recordMenus(browser);
  const menu = await openBrowserMenu(browser);
  // The menu of the overlay names its items without the marks of their access keys.
  expect(
    (await menuEntries(menu)).map((entry) => entry.replace(/ (?:[⌃⌥⇧⌘]+|Ctrl|F\d)\S*$/u, '')),
  ).toEqual(
    process.platform === 'darwin'
      ? [
          'New Tab',
          'New Window',
          'New Private Window',
          'Close Window',
          '-',
          'Zoom: Zoom Out, Reset Zoom, Zoom In, Toggle Full Screen',
          '-',
          'History',
          'Downloads',
          'Bookmarks',
          '-',
          'Command Palette…',
          'Search Tabs…',
          '-',
          'Find…',
          'Reader View',
          'Picture in Picture',
          'Print…',
          'Save Page As…',
          'More Tools',
          '-',
          'Settings…',
          'About Astela',
          'Quit Astela',
        ]
      : [
          'New tab',
          'New window',
          'New private window',
          'Close window',
          '-',
          'Zoom: Zoom out, Reset zoom, Zoom in, Full screen',
          '-',
          'History',
          'Downloads',
          'Bookmarks',
          '-',
          'Command palette…',
          'Search tabs…',
          '-',
          'Find…',
          'Reader view',
          'Picture in picture',
          'Print…',
          'Save page as…',
          'More tools',
          '-',
          'Settings',
          'About Astela',
          process.platform === 'win32' ? 'Exit' : 'Quit',
        ],
  );
  await chooseFromMenu(menu, [process.platform === 'darwin' ? 'Settings…' : 'Settings']);
  await waitForPage(browser, (url) => url.startsWith('app://settings'));
  await expect(browser.shell.getByRole('tab')).toHaveCount(1);
  await expect(browser.shell.getByRole('tab', { name: 'Settings' })).toBeVisible();
  expect(await menuCount(browser)).toBe(0);
});

test('tells the version and quits from the browser menu, and from shortcuts of their own', async () => {
  await browser.close();
  const mac = process.platform === 'darwin';
  const [aboutKeys, quitKeys] = mac
    ? ['Shift+Cmd+Y', 'Shift+Cmd+E']
    : ['Ctrl+Shift+Y', 'Ctrl+Shift+E'];
  browser = await launch([], {
    settings: { 'keys.shortcuts': { 'app.about': [aboutKeys], 'app.quit': [quitKeys] } },
  });
  // The browser shows no message and stays open: the test only notes what it would do.
  await browser.main.evaluate(({ app, dialog }) => {
    const calls: string[] = [];
    const quit = app.quit.bind(app);
    Object.assign(globalThis, {
      appCalls: calls,
      restoreQuit: () => {
        app.quit = quit;
      },
    });
    dialog.showMessageBox = ((_window: unknown, options: Electron.MessageBoxOptions) => {
      calls.push(options.message);
      return Promise.resolve({ response: 0, checkboxChecked: false });
    }) as typeof dialog.showMessageBox;
    app.quit = () => {
      calls.push('quit');
    };
  });
  try {
    const calls = (): Promise<unknown> =>
      browser.main.evaluate(() => Reflect.get(globalThis, 'appCalls') as unknown);
    const about = await browser.main.evaluate(({ app }) => `${app.getName()} ${app.getVersion()}`);
    const [aboutItem, quitItem] = mac
      ? ['About Astela', 'Quit Astela']
      : ['About Astela', process.platform === 'win32' ? 'Exit' : 'Quit'];
    const menu = await openBrowserMenu(browser);
    // The menu shows the shortcuts of its items, as the system writes them.
    const [aboutShown, quitShown] = mac ? ['⇧⌘Y', '⇧⌘E'] : [aboutKeys, quitKeys];
    expect(await menuEntries(menu)).toEqual(
      expect.arrayContaining([`${aboutItem} ${aboutShown}`, `${quitItem} ${quitShown}`]),
    );
    await chooseFromMenu(menu, [aboutItem]);
    await expect.poll(calls).toEqual([about]);
    await chooseFromMenu(await openBrowserMenu(browser), [quitItem]);
    await expect.poll(calls).toEqual([about, 'quit']);
    await pressNative(browser, 'Y', ['primary', 'shift']);
    await expect.poll(calls).toEqual([about, 'quit', about]);
    await pressNative(browser, 'E', ['primary', 'shift']);
    await expect.poll(calls).toEqual([about, 'quit', about, 'quit']);
  } finally {
    await browser.main.evaluate(() => (Reflect.get(globalThis, 'restoreQuit') as () => void)());
  }
});

test('finds settings by their words in English and German, and says when none matches', async () => {
  const page = await openSettings();
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  await search.fill('vertical');
  await expect(page.getByRole('radiogroup', { name: 'Tabs' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Color mode' })).toBeHidden();
  // A German word finds the setting on the English page too.
  await search.fill('Seitenleiste');
  await expect(page.getByRole('radiogroup', { name: 'Tabs' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Density' })).toBeHidden();
  await search.fill('zzzz');
  await expect(page.getByRole('status')).toHaveText('No setting matches zzzz.');
  await search.fill('');
  await expect(page.getByRole('radiogroup', { name: 'Color mode' })).toBeVisible();
});

test('opens a setting from its link, underlines it for a moment and marks its section in the navigation', async () => {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill('app://settings/#tabs.position');
  await address.press('Enter');
  const page = await waitForPage(browser, (url) => url.startsWith('app://settings'));
  await expect(page.getByRole('radio', { name: 'Top' })).toBeFocused();
  // The setting that the link names is underlined for a moment, as by the search.
  const name = page.locator('[data-row="tabs.position"] .label > :first-child');
  await expect(name).toHaveCSS('text-decoration-style', 'wavy');
  await expect(page.locator('[data-match]')).toHaveCount(1);
  await expect(page.locator('[data-match]')).toHaveCount(0, { timeout: 10_000 });
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await sections.getByRole('button', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy' })).toBeInViewport();
  await expect(sections.getByRole('button', { name: 'Privacy' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  // A link to another setting in the same tab goes there, too.
  await page.evaluate(() => {
    location.hash = '#appearance.density';
  });
  await expect(
    page.getByRole('radiogroup', { name: 'Density' }).getByRole('radio', { name: 'Compact' }),
  ).toBeFocused();
  await expect(page.locator('[data-match]')).toHaveAttribute('data-row', 'appearance.density');
});

test('glides to the section that the navigation shows, but not when the system asks for reduced motion', async () => {
  const page = await openSettings();
  const nav = page.getByRole('navigation', { name: 'Sections' }).getByRole('button').first();
  await expect(nav).toHaveCSS('transition-duration', '0.12s, 0.12s');
  /** Where the page stands at each frame after a click on a section of the navigation. */
  const glide = (): Promise<{ tops: number[]; marks: string[]; name: string }> =>
    page.evaluate(async () => {
      scrollTo(0, 0);
      const host = document.querySelector('settings-page');
      const button = [...(host?.shadowRoot?.querySelectorAll<HTMLElement>('nav button') ?? [])].at(
        -3,
      );
      if (button === undefined) throw new Error('The navigation is missing');
      const tops: number[] = [];
      const marks = new Set<string>();
      button.click();
      for (let frame = 0; frame < 90; frame += 1) {
        await new Promise((done) => requestAnimationFrame(done));
        tops.push(document.documentElement.scrollTop);
        const current = host?.shadowRoot?.querySelector('nav button[aria-current="true"]');
        marks.add(current?.textContent.trim() ?? '');
      }
      return { tops, marks: [...marks], name: button.textContent.trim() };
    });
  // Chromium scrolls at once where the system turns the animation of scrolling off, as on some
  // Windows machines, which then answer a smooth scroll at once; the page follows the system.
  const systemGlides = await page.evaluate(() => {
    scrollTo({ top: 0, behavior: 'instant' });
    scrollTo({ top: 200, behavior: 'smooth' });
    const glides = document.documentElement.scrollTop === 0;
    scrollTo({ top: 0, behavior: 'instant' });
    return glides;
  });
  const smooth = await glide();
  const end = smooth.tops.at(-1) ?? 0;
  // The page passes the places on its way, and only the chosen section is marked.
  expect(end).toBeGreaterThan(0);
  expect(smooth.tops.some((top) => top > 0 && top < end)).toBe(systemGlides);
  expect(smooth.marks).toEqual([smooth.name]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await expect(nav).toHaveCSS('transition-duration', '0s, 0s');
    const jump = await glide();
    expect(jump.tops[0]).toBe(jump.tops.at(-1));
  } finally {
    await page.emulateMedia({ reducedMotion: null });
  }
});

test('marks the section in view, also below its heading and at the end of the page', async () => {
  await answerImportLate();
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill('app://settings/#privacy.httpsFirst');
  await address.press('Enter');
  const page = await waitForPage(browser, (url) => url.startsWith('app://settings'));
  await expect(page.getByRole('switch', { name: 'Always use secure connections' })).toBeFocused();
  // The link scrolled past the heading of the section, which is still the one in view.
  await expect(page.getByRole('heading', { name: 'Privacy' })).not.toBeInViewport();
  const sections = page.getByRole('navigation', { name: 'Sections' });
  const marked = (name: string) =>
    expect(sections.getByRole('button', { name, exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
  await marked('Privacy');
  // The import section gets its content only when the search for other browsers answers, so
  // the page ends where it does only from then on; the frames after it carry the new layout.
  await expect(page.getByRole('button', { name: 'Import from Google Chrome' })).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            done();
          });
        });
      }),
  );
  // The last section is short; at the end of the page it is the one in view.
  await page.mouse.wheel(0, 50_000);
  await marked('Setup');
  await page.mouse.wheel(0, -50_000);
  await marked('Appearance');
  // A section that the navigation shows stays marked, also when it cannot reach the top.
  await sections.getByRole('button', { name: 'Default browser' }).click();
  await marked('Default browser');
});

test('shows the changed settings and resets one or all of them', async () => {
  await browser.close();
  const mac = process.platform === 'darwin';
  browser = await launch([], {
    settings: {
      'tabs.position': 'left',
      'appearance.density': 'compact',
      'keys.shortcuts': { 'tab.new': [mac ? 'Shift+Cmd+K' : 'Ctrl+Shift+K'] },
      'network.secureDns': 'secure',
      'network.secureDnsTemplates': 'https://dns.quad9.net/dns-query',
      // Pages to open at start stay changed while the browser restores its last session.
      'startup.urls': ['https://example.com/'],
    },
  });
  const page = await openSettings();
  await page.getByRole('button', { name: 'Show changed settings' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Tabs' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Density' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Color mode' })).toBeHidden();
  // A shortcut of one's own is a changed setting too.
  await expect(page.getByRole('button', { name: 'Change the shortcut of New tab' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Change the shortcut of New window' }),
  ).toBeHidden();
  await page.getByRole('button', { name: 'Reset Tabs' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Tabs' })).toBeHidden();
  // Secure DNS resets with the address of its service.
  const dns = page.getByRole('combobox', { name: 'Use secure DNS' });
  await expect(dns).toHaveValue('https://dns.quad9.net/dns-query');
  await page.getByRole('button', { name: 'Reset Use secure DNS' }).click();
  await expect(dns).toBeHidden();
  // A section of the navigation shows also while only changed settings show.
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await sections.getByRole('button', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy' })).toBeInViewport();
  await expect(dns).toHaveValue('automatic');
  await page.getByRole('button', { name: 'Show changed settings' }).click();
  await page.getByRole('button', { name: 'Reset all settings…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset all' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'No setting differs' })).toHaveText(
    'No setting differs from its default.',
  );
  await page.getByRole('button', { name: 'Show changed settings' }).click();
  await expect(page.getByRole('radio', { name: 'Top' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Normal' })).toBeChecked();
  await expect(page.locator('[data-command="tab.new"] kbd')).toHaveText([mac ? '⌘T' : 'Ctrl+T']);
  // The pages to open, which no row showed, are back to none.
  await page.getByRole('radio', { name: 'Specific pages' }).check();
  await expect(page.getByText('None yet. Without pages, the browser starts')).toBeVisible();
});

test('exports the settings to a file and imports them again', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'settings-file-'));
  const file = join(folder, 'settings.json');
  try {
    const page = await openSettings();
    // The folder of downloads belongs to this computer, so the file leaves it out.
    await browser.main.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, folder);
    await page.getByRole('button', { name: 'Change…' }).click();
    await expect(page.getByText(folder, { exact: true })).toBeVisible();
    await browser.main.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: path });
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, file);
    await page.getByRole('radio', { name: 'Left' }).check();
    await page.getByRole('button', { name: 'Export settings…' }).click();
    await expect
      .poll(() => {
        try {
          return JSON.parse(readFileSync(file, 'utf8')) as unknown;
        } catch {
          return undefined;
        }
      })
      .toEqual({
        $schemaVersion: 1,
        system: process.platform === 'darwin' ? 'macos' : 'pc',
        settings: { 'tabs.position': 'left' },
      });
    await page.getByRole('radio', { name: 'Top' }).check();
    await page.getByRole('button', { name: 'Import settings…' }).click();
    await expect(page.getByRole('radio', { name: 'Left' })).toBeChecked();
    await expect(page.getByRole('status').filter({ hasText: 'Imported settings' })).toHaveText(
      'Imported settings: 1',
    );
    // A file that is not a settings file changes nothing.
    writeFileSync(file, '{"tabs.position": "right"}');
    await page.getByRole('button', { name: 'Import settings…' }).click();
    await expect(page.getByRole('alert')).toHaveText('This file holds no settings of Astela.');
    await expect(page.getByRole('radio', { name: 'Left' })).toBeChecked();
    // The background image of another profile is not in this one, and the shortcuts of
    // another system would mean other keys, so both stay out. A folder of another computer
    // stays out as well; only the system's dialog sets one.
    const mac = process.platform === 'darwin';
    writeFileSync(
      file,
      JSON.stringify({
        $schemaVersion: 1,
        system: mac ? 'pc' : 'macos',
        settings: {
          'tabs.position': 'right',
          'newtab.background': { kind: 'image', file: 'background-0123456789abcdef.png' },
          'keys.shortcuts': { 'tab.new': [mac ? 'Ctrl+Shift+K' : 'Shift+Cmd+K'] },
          'downloads.folder': join(folder, 'elsewhere'),
        },
      }),
    );
    // The page imports at most twice a second.
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Import settings…' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Imported settings' })).toHaveText(
      'Imported settings: 1. Skipped, as your organization manages them or they are not valid here: 2',
    );
    await expect(page.getByRole('radio', { name: 'Right' })).toBeChecked();
    await expect(page.getByText(folder, { exact: true })).toBeVisible();
    await expect(
      page
        .getByRole('radiogroup', { name: 'Background', exact: true })
        .getByRole('radio', { name: 'None' }),
    ).toBeChecked();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('shows English for a language without a translation, also on a German system', async () => {
  await browser.close();
  browser = await launch(['--lang=de'], { settings: { 'i18n.language': 'fr' } });
  const page = await openSettings();
  // The menus and dialogs are English for French; the pages are too, not German.
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Language of the browser' })).toHaveValue('fr');
});

test('switches the language of the browser with a restart that brings the tabs back', async () => {
  await browser.close();
  // A link that this start opened does not open again after the restart.
  browser = await launch(['--', 'http://127.0.0.1:9/link']);
  const page = await openSettings();
  const language = page.getByRole('combobox', { name: 'Language of the browser' });
  const hint = page.getByRole('status').filter({ hasText: 'after a restart' });
  await language.selectOption('de');
  await expect(hint).toBeVisible();
  await language.selectOption('system');
  await expect(hint).toBeHidden();
  await language.selectOption('de');
  await page.getByRole('radio', { name: 'New tab page' }).check();
  await browser.main.evaluate(({ app }) => {
    const calls: unknown[] = [];
    Reflect.set(globalThis, 'restartCalls', calls);
    const quit = app.quit.bind(app);
    app.relaunch = (options) => {
      calls.push(options?.args);
    };
    app.quit = () => {
      calls.push('quit');
      app.quit = quit;
    };
  });
  await page.getByRole('button', { name: 'Restart now' }).click();
  const calls = (): Promise<unknown> =>
    browser.main.evaluate(() => Reflect.get(globalThis, 'restartCalls') as unknown);
  await expect
    .poll(calls)
    .toEqual([expect.arrayContaining(['--lang=en-US', '--restore-last-session']), 'quit']);
  expect(await calls()).not.toEqual([expect.arrayContaining(['http://127.0.0.1:9/link']), 'quit']);
  expect(await calls()).not.toEqual([expect.arrayContaining(['--']), 'quit']);

  // The browser starts again as the restart starts it: in German, and with the tabs of
  // before, although it starts with a new tab page otherwise.
  const { profile } = browser;
  await browser.close({ keepProfile: true });
  browser = await launch(['--restore-last-session'], { profile });
  await expect(
    browser.shell.getByRole('textbox', { name: 'Adress- und Suchleiste' }),
  ).toBeVisible();
  expect((await shellState(browser.shell)).tabs.map((tab) => tab.url)).toEqual(['app://settings/']);
  const restored = await waitForPage(browser, (url) => url.startsWith('app://settings'));
  await expect(restored.getByRole('heading', { name: 'Einstellungen', level: 1 })).toBeVisible();
  // The hint depends on the settings, which the page shows once it has them.
  await expect(restored.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(restored.getByRole('status').filter({ hasText: 'Neustart' })).toHaveCount(0);
  // The dialogs of the browser speak German too.
  await browser.main.evaluate(({ dialog }) => {
    dialog.showSaveDialog = (...args: unknown[]) => {
      Reflect.set(globalThis, 'dialogTitle', Reflect.get(Object(args.at(-1)), 'title'));
      return Promise.resolve({ canceled: true, filePath: '' });
    };
  });
  await restored.getByRole('button', { name: 'Einstellungen exportieren…' }).click();
  await expect
    .poll(() => browser.main.evaluate(() => Reflect.get(globalThis, 'dialogTitle') as unknown))
    .toBe('Einstellungen exportieren');
});

test('scales the controls with the density, and the text with the text size and the font', async () => {
  const page = await openSettings();
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  const height = (): Promise<string> => address.evaluate((input) => getComputedStyle(input).height);
  // The address bar has the height of a large control at each density.
  expect(await height()).toBe('36px');
  const density = page.getByRole('radiogroup', { name: 'Density' });
  await density.getByRole('radio', { name: 'Compact' }).check();
  await expect.poll(height).toBe('32px');
  // A long name of a section wraps inside its button, also at the compact density.
  const overflowing = (): Promise<string[]> =>
    page
      .locator('nav button')
      .evaluateAll((buttons) =>
        buttons
          .filter((button) => button.scrollHeight > button.clientHeight)
          .map((button) => button.textContent),
      );
  expect(await overflowing()).toEqual([]);
  await density.getByRole('radio', { name: 'Comfortable' }).check();
  await expect.poll(height).toBe('44px');
  const body = (property: 'fontSize' | 'fontFamily') => () =>
    page.evaluate((name) => getComputedStyle(document.body)[name], property);
  expect(await body('fontSize')()).toBe('14px');
  await page.getByRole('radio', { name: 'Larger' }).check();
  await expect.poll(body('fontSize')).toBe('17px');
  await expect.poll(() => browser.shell.evaluate(token, '--font-size-ui')).toBe('17px');
  const font = page.getByRole('textbox', { name: 'Font of the browser' });
  await font.fill('Inter Display');
  await font.blur();
  await expect.poll(body('fontFamily')).toMatch(/^"Inter Display", /);
  await font.fill('x";} body{color:red');
  await font.blur();
  await expect(page.getByRole('alert')).toHaveText(
    'Use letters, digits, spaces, dots, hyphens and underscores only.',
  );
  await expect.poll(body('fontFamily')).toMatch(/^"Inter Display", /);
});

test('gives web pages that open after a change the text size and the fonts of the settings', async () => {
  const server = new FixtureServer();
  await server.start();
  try {
    const page = await openSettings();
    await page.getByRole('combobox', { name: 'Text size of web pages' }).selectOption('Very large');
    const standard = page.getByRole('textbox', { name: 'Standard' });
    await standard.fill('DejaVu Serif');
    await standard.blur();
    await expect
      .poll(() => page.evaluate(() => window.bridge.invoke('settings.getAll', {})))
      .toMatchObject({
        settings: expect.arrayContaining([
          expect.objectContaining({ key: 'fonts.size', value: 24 }),
          expect.objectContaining({
            key: 'fonts.web',
            value: { standard: 'DejaVu Serif', serif: '', sansSerif: '', fixed: '' },
          }),
        ]),
      });
    const tabs = await browser.shell.getByRole('tab').count();
    await pressNative(browser, 'T', ['primary']);
    await expect(browser.shell.getByRole('tab')).toHaveCount(tabs + 1);
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill(`${server.origin}/index.html`);
    await address.press('Enter');
    const web = await waitForPage(browser, (url) => url.endsWith('/index.html'));
    const style = await web.evaluate(() => {
      const body = getComputedStyle(document.body);
      return { size: body.fontSize, family: body.fontFamily };
    });
    expect(style).toEqual({ size: '24px', family: '"DejaVu Serif"' });
    // A name that is not one is refused.
    await standard.fill('x";}');
    await standard.blur();
    await expect(page.getByRole('alert')).toHaveText(
      'Use letters, digits, spaces, dots, hyphens and underscores only.',
    );
  } finally {
    await server.stop();
  }
});

test('chooses the pages to open at start and the home page', async () => {
  const page = await openSettings();
  await expect(page.getByRole('textbox', { name: 'Page to add' })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Specific pages' }).check();
  const add = page.getByRole('textbox', { name: 'Page to add' });
  await add.fill('example.com');
  await add.press('Enter');
  const list = page.getByRole('list', { name: 'Pages to open' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('https://example.com/');
  await add.fill('not a page');
  await add.press('Enter');
  await expect(page.getByRole('alert')).toHaveText(
    'Enter a web address, such as example.com or https://example.com/page.',
  );
  const home = page.getByRole('textbox', { name: 'Home page' });
  await home.fill('example.org');
  await home.blur();
  await expect
    .poll(() => page.evaluate(() => window.bridge.invoke('settings.getAll', {})))
    .toMatchObject({
      settings: expect.arrayContaining([
        expect.objectContaining({ key: 'startup.page', value: 'pages' }),
        expect.objectContaining({ key: 'startup.urls', value: ['https://example.com/'] }),
        expect.objectContaining({ key: 'home.page', value: 'https://example.org/' }),
      ]),
    });
});

test('chooses the folder of downloads only in the dialog of the system', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'settings-downloads-'));
  try {
    const page = await openSettings();
    await expect(page.getByText('The downloads folder of the system')).toBeVisible();
    await browser.main.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, folder);
    await page.getByRole('button', { name: 'Change…' }).click();
    await expect(page.getByText(folder)).toBeVisible();
    // The page cannot name a folder itself.
    expect(
      await page.evaluate(() =>
        window.bridge.invoke('settings.set', { key: 'downloads.folder', value: '/' }),
      ),
    ).toEqual({ ok: false, error: 'invalid' });
    await page.getByRole('switch', { name: /Ask where to save each file/ }).check();
    await expect
      .poll(() => page.evaluate(() => window.bridge.invoke('settings.getAll', {})))
      .toMatchObject({
        settings: expect.arrayContaining([
          expect.objectContaining({ key: 'downloads.folder', value: folder }),
          expect.objectContaining({ key: 'downloads.ask', value: true }),
        ]),
      });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('adds a search engine with a keyword and makes it the default', async () => {
  const page = await openSettings();
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await field('Name').fill('Example');
  await field('Keyword').fill('@ex');
  await field('Address with %s').fill('https://search.example/?q=%s');
  await page.locator('form.add-engine').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('starts with neither ! nor @');
  await field('Keyword').fill('ex');
  await field('Address with %s').press('Enter');
  const engines = page.getByRole('list', { name: 'Search engines and keywords' });
  await expect(engines.getByRole('listitem').filter({ hasText: 'Example' })).toContainText('ex');
  await page
    .getByRole('combobox', { name: 'Search engine', exact: true })
    .selectOption({ label: 'Example' });
  await expect
    .poll(() => page.evaluate(() => window.bridge.invoke('settings.getAll', {})))
    .toMatchObject({
      settings: expect.arrayContaining([
        expect.objectContaining({
          key: 'search.urlTemplate',
          value: 'https://search.example/?q=%s',
        }),
        expect.objectContaining({
          key: 'search.engines',
          value: [{ name: 'Example', keyword: 'ex', url: 'https://search.example/?q=%s' }],
        }),
      ]),
    });
  await engines.getByRole('button', { name: 'Remove Example' }).click();
  await expect(engines.getByRole('listitem').filter({ hasText: 'Example' })).toHaveCount(0);
});

test('shows, hides and moves the buttons of the toolbar', async () => {
  const page = await openSettings();
  const buttons = (): Promise<string[]> =>
    browser.shell.evaluate(() =>
      [...(document.querySelector('app-shell')?.shadowRoot?.querySelectorAll('nav .icon') ?? [])]
        .map((button) => [...button.classList].find((name) => name !== 'icon') ?? '')
        .filter((name) => ['reader', 'pip', 'bookmark', 'blocker', 'downloads'].includes(name)),
    );
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await pressNative(browser, 'T', ['primary']);
  // What is typed goes to the active tab, so the typing waits until the new tab shows.
  await expect(browser.shell.getByRole('tab')).toHaveCount(2);
  await address.fill('http://127.0.0.1:9/');
  await address.press('Enter');
  await expect.poll(buttons).toEqual(['bookmark', 'blocker']);
  await browser.shell.getByRole('tab', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Move Content blocker to the left' }).click();
  await page.getByRole('checkbox', { name: 'Bookmark star' }).uncheck();
  await expect
    .poll(() => page.evaluate(() => window.bridge.invoke('settings.getAll', {})))
    .toMatchObject({
      settings: expect.arrayContaining([
        expect.objectContaining({
          key: 'toolbar.items',
          value: ['reader', 'pictureInPicture', 'shield', 'downloads'],
        }),
      ]),
    });
  await page.getByRole('checkbox', { name: 'Bookmark star' }).check();
  await page.getByRole('checkbox', { name: 'Downloads' }).uncheck();
  await browser.shell.getByRole('tab', { name: /127\.0\.0\.1/ }).click();
  await expect.poll(buttons).toEqual(['blocker', 'bookmark']);
  // Without its button, the shortcut opens the list of downloads at the menu.
  await pressNative(
    browser,
    process.platform === 'darwin' ? 'L' : 'J',
    process.platform === 'darwin' ? ['primary', 'alt'] : ['primary'],
  );
  const overlay = await overlayPage(browser);
  await expect(overlay.getByRole('dialog', { name: 'Downloads' })).toBeVisible();
});

test('keeps the focus on a toolbar button while it moves', async () => {
  const page = await openSettings();
  const items = (): Promise<unknown> =>
    page.evaluate(async () => {
      const result = await window.bridge.invoke('settings.getAll', {});
      const settings: unknown[] =
        typeof result === 'object' && result !== null && 'settings' in result
          ? [result.settings].flat()
          : [];
      return settings.find(
        (setting) =>
          typeof setting === 'object' &&
          setting !== null &&
          'key' in setting &&
          setting.key === 'toolbar.items',
      );
    });
  await page.evaluate(() => window.bridge.invoke('settings.reset', { keys: ['toolbar.items'] }));
  await expect.poll(items).toMatchObject({
    value: ['reader', 'pictureInPicture', 'bookmark', 'shield', 'downloads'],
  });
  const rows = page.getByRole('list', { name: 'Toolbar' }).getByRole('listitem');
  const right = page.getByRole('button', { name: 'Move Bookmark star to the right' });
  await right.focus();
  await page.keyboard.press('Enter');
  await expect.poll(items).toMatchObject({
    value: ['reader', 'pictureInPicture', 'shield', 'bookmark', 'downloads'],
  });
  await expect(rows).toHaveText([
    /Reader view/,
    /Picture in picture/,
    /Content blocker/,
    /Bookmark star/,
    /Downloads/,
  ]);
  await expect(right).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(items).toMatchObject({
    value: ['reader', 'pictureInPicture', 'shield', 'downloads', 'bookmark'],
  });
  await expect(rows).toHaveText([
    /Reader view/,
    /Picture in picture/,
    /Content blocker/,
    /Downloads/,
    /Bookmark star/,
  ]);
  // At the end of the list, the focus moves to the other button of the same item.
  await expect(right).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move Bookmark star to the left' })).toBeFocused();
});

test('adds and removes shortcuts of the new tab page', async () => {
  const page = await openSettings();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Example');
  const shortcut = page.getByRole('textbox', { name: 'Address of the shortcut' });
  await shortcut.fill('example.com');
  await shortcut.press('Enter');
  const list = page.getByRole('list', { name: 'Shortcuts' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await shortcut.fill('javascript:alert(1)');
  await shortcut.press('Enter');
  await expect(page.getByRole('alert')).toHaveText(
    'Enter a web address, such as example.com or https://example.com/page.',
  );
  await expect
    .poll(() => page.evaluate(() => window.bridge.invoke('settings.getAll', {})))
    .toMatchObject({
      settings: expect.arrayContaining([
        expect.objectContaining({
          key: 'newtab.tiles',
          value: [{ title: 'Example', url: 'https://example.com/' }],
        }),
      ]),
    });
  await list.getByRole('button', { name: 'Remove Example' }).click();
  await expect(list).toHaveCount(0);
});

test('clears the history, the cookies and the cache of web pages', async () => {
  const server = new FixtureServer();
  await server.start();
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill(`${server.origin}/index.html`);
    await address.press('Enter');
    const web = await waitForPage(browser, (url) => url.endsWith('/index.html'));
    await web.evaluate(() => {
      document.cookie = 'kept=yes; max-age=3600';
    });
    const stored = (): Promise<{ cookies: number; cache: number }> =>
      browser.main.evaluate(async ({ session }) => {
        const pages = session.fromPartition('persist:default');
        return { cookies: (await pages.cookies.get({})).length, cache: await pages.getCacheSize() };
      });
    await expect.poll(async () => (await stored()).cookies).toBe(1);
    // The visit is in the history and the page in the cache before they are cleared.
    await expect.poll(async () => (await stored()).cache).toBeGreaterThan(0);
    const visited = async (): Promise<number> => {
      await address.fill('app://history');
      await address.press('Enter');
      const history = await waitForPage(browser, (url) => url.startsWith('app://history'));
      await expect(history.locator('html')).toHaveAttribute('data-ready', 'true');
      return history.getByRole('button', { name: /^Fixture home/ }).count();
    };
    expect(await visited()).toBeGreaterThan(0);
    const page = await openSettings();
    await page.getByRole('button', { name: 'Clear…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Clear browsing data' });
    await dialog.getByRole('combobox', { name: 'Time range' }).selectOption('all');
    await dialog.getByRole('button', { name: 'Clear data' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'cleared' })).toHaveText(
      'The browsing data is cleared.',
    );
    expect(await stored()).toEqual({ cookies: 0, cache: 0 });
    expect(await visited()).toBe(0);
  } finally {
    await server.stop();
  }
});

test('keeps the data when the question is cancelled', async () => {
  const server = new FixtureServer();
  await server.start();
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill(`${server.origin}/index.html`);
    await address.press('Enter');
    const web = await waitForPage(browser, (url) => url.endsWith('/index.html'));
    await web.evaluate(() => {
      document.cookie = 'kept=yes; max-age=3600';
    });
    const cookies = (): Promise<number> =>
      browser.main.evaluate(async ({ session }) => {
        return (await session.fromPartition('persist:default').cookies.get({})).length;
      });
    await expect.poll(cookies).toBe(1);
    const page = await openSettings();
    await page.getByRole('button', { name: 'Clear…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Clear browsing data' });
    await expect(dialog.getByRole('combobox', { name: 'Time range' })).toHaveValue('hour');
    await expect(dialog.getByRole('checkbox', { name: 'History' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'cleared' })).toHaveCount(0);
    // The cookie and the visit are still there.
    expect(await cookies()).toBe(1);
    await address.fill('app://history');
    await address.press('Enter');
    const history = await waitForPage(browser, (url) => url.startsWith('app://history'));
    await expect(history.getByRole('button', { name: /^Fixture home/ })).toBeVisible();
  } finally {
    await server.stop();
  }
});

test('applies the secure DNS provider that is chosen, and turns it off', async () => {
  const page = await openSettings();
  // The host resolver gives nothing back, so the test records how the browser sets it.
  await browser.main.evaluate(({ app }) => {
    const calls: unknown[] = [];
    Reflect.set(globalThis, 'resolverCalls', calls);
    app.configureHostResolver = (options) => {
      calls.push(options);
    };
  });
  const lastCall = (): Promise<unknown> =>
    browser.main.evaluate(() => (Reflect.get(globalThis, 'resolverCalls') as unknown[]).at(-1));
  const dns = page.getByRole('combobox', { name: 'Use secure DNS' });
  await expect(dns).toHaveValue('automatic');
  await dns.selectOption({ label: 'Quad9 (9.9.9.9)' });
  await expect.poll(lastCall).toEqual({
    secureDnsMode: 'secure',
    secureDnsServers: ['https://dns.quad9.net/dns-query'],
  });
  await dns.selectOption({ label: 'Other service' });
  const service = page.getByRole('textbox', { name: 'Address of the DNS over HTTPS service' });
  await service.fill('dns.example');
  await service.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Enter the https address');
  await service.fill('https://dns.example/dns-query');
  await service.press('Enter');
  await expect.poll(lastCall).toEqual({
    secureDnsMode: 'secure',
    secureDnsServers: ['https://dns.example/dns-query'],
  });
  await dns.selectOption({ label: 'Off' });
  await expect.poll(lastCall).toEqual({ secureDnsMode: 'off', secureDnsServers: [] });
});

test('starts with the provider of the system when an address for secure DNS is not valid', async () => {
  await browser.close();
  // Chromium refuses such an address; it once stopped every start of the browser.
  browser = await launch([], {
    settings: { 'network.secureDnsTemplates': 'https://dns.example/dns-query{?dns' },
  });
  const page = await openSettings();
  const dns = page.getByRole('combobox', { name: 'Use secure DNS' });
  await expect(dns).toHaveValue('automatic');
  // The page refuses an address with the variable in its host, too.
  await dns.selectOption({ label: 'Other service' });
  const service = page.getByRole('textbox', { name: 'Address of the DNS over HTTPS service' });
  await service.fill('https://{dns}.example/');
  await service.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Enter the https address');
});
test('changes the shortcut of a command, keeps conflicts and text keys out, and resets it', async () => {
  const page = await openSettings();
  const mac = process.platform === 'darwin';
  const tabs = async (): Promise<number> => (await shellState(browser.shell)).tabs.length;
  const keys = (command: string): Promise<string[]> =>
    page.locator(`[data-command="${command}"] kbd`).allTextContents();
  const change = page.getByRole('button', { name: 'Change the shortcut of New tab' });
  await expect.poll(() => keys('tab.new')).toEqual([mac ? '⌘T' : 'Ctrl+T']);
  await change.click();
  await expect(change).toHaveText('Press keys…');
  await pressNative(browser, 'K', ['primary', 'shift'], 'app://settings');
  await expect.poll(() => keys('tab.new')).toEqual([mac ? '⇧⌘K' : 'Ctrl+Shift+K']);
  // The new shortcut opens a tab, and the old one does nothing now.
  const before = await tabs();
  await pressNative(browser, 'K', ['primary', 'shift']);
  await expect.poll(tabs).toBe(before + 1);
  await pressNative(browser, 'T', ['primary']);
  await browser.main.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
  expect(await tabs()).toBe(before + 1);
  await expect(page.getByRole('button', { name: 'Reset the shortcut of New tab' })).toBeVisible();
  // A shortcut of another command needs a confirmation, and moves.
  await browser.shell.getByRole('tab', { name: 'Settings' }).click();
  await change.click();
  await expect(change).toHaveText('Press keys…');
  await pressNative(browser, 'D', ['primary'], 'app://settings');
  const taken = page.getByRole('alert').filter({ hasText: 'is the shortcut of' });
  await expect(taken).toContainText(
    `${mac ? '⌘D' : 'Ctrl+D'} is the shortcut of Bookmark the page.`,
  );
  await taken.getByRole('button', { name: 'Use it for New tab' }).click();
  await expect.poll(() => keys('tab.new')).toEqual([mac ? '⌘D' : 'Ctrl+D']);
  await expect.poll(() => keys('bookmark.toggle')).toEqual([]);
  // A key that types text is no shortcut.
  await change.click();
  await expect(change).toHaveText('Press keys…');
  await pressNative(browser, 'K', [], 'app://settings');
  await expect(page.getByRole('alert')).toContainText('This key types or edits text');
  // So is a key that edits text in pages, such as paste.
  await change.click();
  await expect(change).toHaveText('Press keys…');
  await pressNative(browser, 'V', ['primary'], 'app://settings');
  await expect(page.getByRole('alert')).toContainText('This key types or edits text');
  await expect.poll(() => keys('tab.new')).toEqual([mac ? '⌘D' : 'Ctrl+D']);
  await page.getByRole('button', { name: 'Reset the shortcut of New tab' }).click();
  await expect.poll(() => keys('tab.new')).toEqual([mac ? '⌘T' : 'Ctrl+T']);
  await expect.poll(() => keys('bookmark.toggle')).toEqual([mac ? '⌘D' : 'Ctrl+D']);
  // A shortcut of one's own moves too, also from a command further down the list.
  const downloads = page.getByRole('button', { name: 'Change the shortcut of Open the downloads' });
  await downloads.click();
  await expect(downloads).toHaveText('Press keys…');
  await pressNative(browser, 'Y', ['primary', 'shift'], 'app://settings');
  const own = mac ? '⇧⌘Y' : 'Ctrl+Shift+Y';
  await expect.poll(() => keys('downloads.open')).toEqual([own]);
  await browser.shell.getByRole('tab', { name: 'Settings' }).click();
  await change.click();
  await expect(change).toHaveText('Press keys…');
  await pressNative(browser, 'Y', ['primary', 'shift'], 'app://settings');
  await page
    .getByRole('alert')
    .filter({ hasText: 'is the shortcut of' })
    .getByRole('button', { name: 'Use it for New tab' })
    .click();
  await expect.poll(() => keys('tab.new')).toEqual([own]);
  await expect.poll(() => keys('downloads.open')).toEqual([]);
  const count = await tabs();
  await pressNative(browser, 'Y', ['primary', 'shift']);
  await expect.poll(tabs).toBe(count + 1);
});

test('gives Duplicate the tab a shortcut of its own, which duplicates the active tab', async () => {
  const server = new FixtureServer();
  await server.start();
  try {
    const page = await openSettings();
    const mac = process.platform === 'darwin';
    const row = page.locator('[data-command="tab.duplicate"]');
    const keys = (): Promise<string[]> => row.locator('kbd').allTextContents();
    const urls = async (): Promise<string[]> =>
      (await shellState(browser.shell)).tabs.map((tab) => tab.url);
    // The commands of the menu of a tab have no shortcut until they get one.
    await expect(row).toContainText('No shortcut');
    const change = page.getByRole('button', { name: 'Change the shortcut of Duplicate the tab' });
    await change.click();
    await expect(change).toHaveText('Press keys…');
    await pressNative(browser, 'Y', ['primary', 'shift'], 'app://settings');
    await expect.poll(keys).toEqual([mac ? '⇧⌘Y' : 'Ctrl+Shift+Y']);
    // Two web pages in tabs of their own, and the first of them in front.
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    const first = `${server.origin}/index.html`;
    const second = `${server.origin}/second.html`;
    for (const url of [first, second]) {
      await pressNative(browser, 'T', ['primary']);
      await address.fill(url);
      await address.press('Enter');
      await waitForPage(browser, (current) => current === url);
    }
    await browser.shell.getByRole('tab', { name: 'Fixture home' }).click();
    await expect(browser.shell.getByRole('tab', { selected: true })).toHaveAttribute(
      'title',
      'Fixture home',
    );
    expect(await urls()).toEqual(['app://settings/', first, second]);
    // The keys open the page of the active tab again, in a new tab right after it.
    await pressNative(browser, 'Y', ['primary', 'shift'], first);
    await expect.poll(urls).toEqual(['app://settings/', first, first, second]);
    const state = await shellState(browser.shell);
    expect(state.tabs.findIndex((tab) => tab.id === state.activeTabId)).toBe(2);
    // Reset takes the shortcut away again, and the keys do nothing.
    await browser.shell.getByRole('tab', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Reset the shortcut of Duplicate the tab' }).click();
    await expect(row).toContainText('No shortcut');
    await expect.poll(keys).toEqual([]);
    await pressNative(browser, 'Y', ['primary', 'shift']);
    await browser.main.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
    expect(await urls()).toEqual(['app://settings/', first, first, second]);
  } finally {
    await server.stop();
  }
});

test('names closing the tabs to the right after the tabs below while the tab strip is at a side', async () => {
  const page = await openSettings();
  const row = page.locator('[data-command="tab.closeRight"]');
  await expect(row).toContainText('Close the tabs to the right');
  const tabs = page.getByRole('radiogroup', { name: 'Tabs' });
  await tabs.getByRole('radio', { name: 'Left' }).check();
  // The menu of a tab in a side strip says the same, and so does the row.
  await expect(row).toContainText('Close the tabs below');
  await expect(row).not.toContainText('to the right');
  await expect(
    page.getByRole('button', { name: 'Change the shortcut of Close the tabs below' }),
  ).toBeVisible();
  // The search finds the row by either name, in English and in German.
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  for (const words of ['tabs below', 'tabs darunter', 'tabs to the right', 'tabs rechts']) {
    await search.fill(words);
    await expect(row).toBeVisible();
  }
  await search.fill('');
  await tabs.getByRole('radio', { name: 'Top' }).check();
  await expect(row).toContainText('Close the tabs to the right');
});

/** The names that people give the content blocker, in English and German. */
const blockerNames = [
  'AdBlocker',
  'Adblocker',
  'Ad-Blocker',
  'ad blocker',
  'content blocker',
  'Inhaltsblocker',
  'Werbeblocker',
];

test('underlines the setting that the search names, also by a name that it does not show, in English and German', async () => {
  const page = await openSettings();
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  const name = page.locator('[data-row="contentBlocker.enabled"] .label > :first-child');
  for (const query of [...blockerNames, 'block ads']) {
    await search.fill(query);
    await expect(name).toHaveText('Block ads and trackers');
    await expect(name).toHaveCSS('text-decoration-style', 'wavy');
    await expect(page.locator('[data-match]')).toHaveCount(1);
  }
  // A part of a word finds the setting, but names none yet.
  await search.fill('adbl');
  await expect(name).toBeVisible();
  await expect(page.locator('[data-match]')).toHaveCount(0);
  await search.fill('');

  await browser.close();
  browser = await launch([], { settings: { 'i18n.language': 'de' } });
  const field = browser.shell.getByRole('textbox', { name: 'Adress- und Suchleiste' });
  await field.fill('app://settings');
  await field.press('Enter');
  const german = await waitForPage(browser, (url) => url.startsWith('app://settings'));
  const suche = german.getByRole('searchbox', { name: 'Einstellungen durchsuchen' });
  const label = german.locator('[data-row="contentBlocker.enabled"] .label > :first-child');
  for (const query of blockerNames) {
    await suche.fill(query);
    await expect(label).toHaveText('Werbung und Tracker blockieren');
    await expect(label).toHaveCSS('text-decoration-style', 'wavy');
    await expect(german.locator('[data-match]')).toHaveCount(1);
  }
});

test('shows the shortcut that the system gives Quit Astela, next to one of its own', async () => {
  const page = await openSettings();
  const mac = process.platform === 'darwin';
  const row = page.locator('[data-command="app.quit"]');
  const keys = (): Promise<string[]> => row.locator('kbd').allTextContents();
  const note = row.getByText('comes from the system and cannot be changed');
  // On macOS, Command+Q quits through the application menu, whatever the settings say.
  if (mac) {
    await expect.poll(keys).toEqual(['⌘Q']);
    await expect(note).toHaveText('⌘Q comes from the system and cannot be changed.');
  } else {
    await expect(row).toContainText('No shortcut');
    await expect(note).toHaveCount(0);
  }
  const change = page.getByRole('button', { name: 'Change the shortcut of Quit Astela' });
  await change.click();
  await expect(change).toHaveText('Press keys…');
  await pressNative(browser, 'E', ['primary', 'shift'], 'app://settings');
  const own = mac ? '⇧⌘E' : 'Ctrl+Shift+E';
  await expect.poll(keys).toEqual(mac ? [own, '⌘Q'] : [own]);
  // Reset takes only the shortcut of one's own away.
  await page.getByRole('button', { name: 'Reset the shortcut of Quit Astela' }).click();
  await expect.poll(keys).toEqual(mac ? ['⌘Q'] : []);
  await expect(note).toHaveCount(mac ? 1 : 0);
});

/** The background color that the shell paints with. */
function surface(): Promise<string> {
  return browser.shell.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--surface-0').trim(),
  );
}

test('colors every view with the theme and the custom colors, and imports a theme', async () => {
  const page = await openSettings();
  const before = await surface();
  await page.getByRole('radio', { name: 'Forest' }).check();
  await expect.poll(surface).toBe('oklch(96.8% 0.01 155)');
  // Open windows take the theme's color too, which shows where no page has painted yet.
  await expect
    .poll(() =>
      browser.main.evaluate(({ BaseWindow }) =>
        BaseWindow.getAllWindows()[0]?.getBackgroundColor().toLowerCase(),
      ),
    )
    .toBe('#eff7f1');
  await page.getByRole('radio', { name: 'Custom' }).check();
  await expect.poll(surface).toBe(before);
  const background = page.getByRole('textbox', {
    name: 'Background in the light mode',
    exact: true,
  });
  await background.evaluate((input: HTMLInputElement) => {
    input.value = '#fdf6e3';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect.poll(surface).toBe('#fdf6e3');
  // Text in the color of its background cannot be read; the page says so.
  await page
    .getByRole('textbox', { name: 'Text in the light mode', exact: true })
    .evaluate((input: HTMLInputElement) => {
      input.value = '#fdf6e3';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  await expect(page.getByRole('alert').filter({ hasText: 'Text on Background' })).toContainText(
    'has a contrast of 1.0:1 in the light mode',
  );
  // Texts show on the color under the pointer as well, such as the marked section.
  await expect(
    page.getByRole('alert').filter({ hasText: 'Text on Pointer over a control' }),
  ).toContainText('in the light mode');
  const folder = mkdtempSync(join(tmpdir(), 'theme-'));
  const path = join(folder, 'theme.json');
  writeFileSync(
    path,
    JSON.stringify({ $schemaVersion: 1, light: { 'surface-0': '#eef6ff' }, dark: {} }),
  );
  try {
    await browser.main.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] });
    }, path);
    await page.getByRole('button', { name: 'Import…' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'theme' })).toHaveText(
      'The theme is imported.',
    );
    await expect.poll(surface).toBe('#eef6ff');
    await expect(page.getByRole('alert').filter({ hasText: 'Text on Background' })).toHaveCount(0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('lists the page tools and turns the reader view off and on', async () => {
  const server = new FixtureServer();
  await server.start();
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    const article = `${server.origin}/article.html`;
    await address.fill(article);
    await address.press('Enter');
    const button = browser.shell.getByRole('button', { name: 'Reader view', exact: true });
    await expect(button).toBeVisible();
    await pressNative(browser, 'T', ['primary']);
    // What is typed goes to the active tab, so the typing waits until the new tab shows.
    await expect(browser.shell.getByRole('tab')).toHaveCount(2);
    await address.fill('app://settings/#pageTools');
    await address.press('Enter');
    const page = await waitForPage(browser, (url) => url.startsWith('app://settings'));
    await expect(page.getByRole('heading', { name: 'Page tools' })).toBeVisible();
    const offer = page.getByRole('switch', { name: /Offer the reader view/ });
    await expect(offer).toBeChecked();
    const font = page.getByRole('radiogroup', { name: 'Font of the reader view' });
    await expect(font.getByRole('radio', { name: 'Font of the browser' })).toBeChecked();
    await expect(font.getByRole('radio', { name: 'Serif font of web pages' })).not.toBeChecked();
    // The button goes from the tab of the article at once, and comes back with its check.
    await offer.uncheck();
    await browser.shell.getByRole('tab').first().click();
    await expect(address).toHaveValue(article);
    await expect(button).toHaveCount(0);
    await browser.shell.getByRole('tab', { name: 'Settings' }).click();
    await offer.check();
    await browser.shell.getByRole('tab').first().click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await server.stop();
  }
});

test('lists picture in picture among the page tools and turns its button off and on', async () => {
  const server = new FixtureServer();
  await server.start();
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    const video = `${server.origin}/video.html`;
    await address.fill(video);
    await address.press('Enter');
    const button = browser.shell.getByRole('button', { name: 'Picture in picture', exact: true });
    await expect(button).toBeVisible();
    await pressNative(browser, 'T', ['primary']);
    // What is typed goes to the active tab, so the typing waits until the new tab shows.
    await expect(browser.shell.getByRole('tab')).toHaveCount(2);
    await address.fill('app://settings/#pictureInPicture.enabled');
    await address.press('Enter');
    const page = await waitForPage(browser, (url) => url.startsWith('app://settings'));
    await expect(page.getByRole('heading', { name: 'Page tools' })).toBeVisible();
    const offer = page.getByRole('switch', { name: /Offer picture in picture/ });
    await expect(offer).toBeChecked();
    await expect(offer).toBeFocused();
    // The button goes from the tab of the video at once, and comes back once it is on.
    await offer.uncheck();
    await browser.shell.getByRole('tab').first().click();
    await expect(address).toHaveValue(video);
    await expect(button).toHaveCount(0);
    await browser.shell.getByRole('tab', { name: 'Settings' }).click();
    await offer.check();
    await browser.shell.getByRole('tab').first().click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await server.stop();
  }
});

test('turns sleeping tabs off and chooses after how long they sleep, in English and German', async () => {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill('app://settings/#tabs.sleep');
  await address.press('Enter');
  const page = await waitForPage(browser, (url) => url.startsWith('app://settings'));
  const sleep = page.getByRole('switch', { name: /Put inactive tabs to sleep/ });
  await expect(sleep).toBeFocused();
  await expect(sleep).toBeChecked();
  await expect(page.getByRole('heading', { name: 'Performance' })).toBeVisible();
  const after = page.getByRole('combobox', { name: 'Put tabs to sleep after' });
  await expect(after).toHaveValue('3600');
  await expect(after.locator('option:checked')).toHaveText('1 hour');
  // 30 seconds is only for policies and the settings file.
  expect(await after.locator('option').allTextContents()).toEqual(
    [
      '5 minutes',
      '15 minutes',
      '30 minutes',
      '1 hour',
      '2 hours',
      '3 hours',
      '6 hours',
      '12 hours',
    ].map((text) => expect.stringContaining(text)),
  );
  await after.selectOption({ label: '2 hours' });
  await expect
    .poll(() => page.evaluate(() => window.bridge.invoke('settings.getAll', {})))
    .toMatchObject({
      settings: expect.arrayContaining([
        expect.objectContaining({ key: 'tabs.sleepAfter', value: 7200 }),
      ]),
    });
  await sleep.uncheck();
  await expect(after).toBeDisabled();
  await expect
    .poll(() => page.evaluate(() => window.bridge.invoke('settings.getAll', {})))
    .toMatchObject({
      settings: expect.arrayContaining([
        expect.objectContaining({ key: 'tabs.sleep', value: false }),
      ]),
    });
  // A German word finds the rows on the English page too.
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  await search.fill('schlafen');
  await expect(sleep).toBeVisible();
  await expect(after).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Color mode' })).toBeHidden();

  await browser.close();
  browser = await launch(['--lang=de'], { settings: { 'tabs.sleepAfter': 30 } });
  const field = browser.shell.getByRole('textbox', { name: 'Adress- und Suchleiste' });
  await field.fill('app://settings/#tabs.sleepAfter');
  await field.press('Enter');
  const german = await waitForPage(browser, (url) => url.startsWith('app://settings'));
  await expect(german.getByRole('heading', { name: 'Leistung' })).toBeVisible();
  await expect(german.getByRole('switch', { name: /Inaktive Tabs schlafen legen/ })).toBeChecked();
  const nach = german.getByRole('combobox', { name: 'Tabs schlafen legen nach' });
  await expect(nach).toBeFocused();
  await expect(nach).toHaveValue('30');
  await expect(nach.locator('option:checked')).toHaveText('30 Sekunden');
  await expect(nach.locator('option')).toHaveCount(9);
  await nach.selectOption({ label: '1 Stunde' });
  await expect(nach).toHaveValue('3600');
  await expect(nach.locator('option')).toHaveCount(8);
  await expect(nach.locator('option').first()).toHaveText('5 Minuten');
});

/** The background color of an element, as its page computes it. */
function backgroundOf(element: Locator): Promise<string> {
  return element.evaluate((node) => getComputedStyle(node).backgroundColor);
}

test('lights up a choice or a button under the pointer, but not one that cannot be used', async () => {
  await browser.close();
  browser = await launch([], { settings: { 'tabs.sleep': false } });
  const page = await openSettings();
  // Without motion, the color under the pointer shows at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const language = page.getByRole('combobox', { name: 'Language of the browser' });
  const after = page.getByRole('combobox', { name: 'Put tabs to sleep after' });
  await expect(after).toBeDisabled();
  const rest = await backgroundOf(after);
  await language.hover();
  await expect.poll(() => backgroundOf(language)).not.toBe(rest);
  await after.hover();
  await expect.poll(() => after.evaluate((node) => node.matches(':hover'))).toBe(true);
  expect(await backgroundOf(after)).toBe(rest);

  // Reset all of the shortcuts cannot be clicked while no shortcut is changed.
  const exportButton = page.getByRole('button', { name: 'Export settings…' });
  const resetAll = page
    .locator('[data-row="shortcuts-reset"]')
    .getByRole('button', { name: 'Reset all' });
  await expect(resetAll).toBeDisabled();
  const unlit = await backgroundOf(resetAll);
  await exportButton.hover();
  await expect.poll(() => backgroundOf(exportButton)).not.toBe(unlit);
  await resetAll.hover();
  await expect.poll(() => resetAll.evaluate((node) => node.matches(':hover'))).toBe(true);
  expect(await backgroundOf(resetAll)).toBe(unlit);

  // The primary button of a dialog keeps its accent under the pointer.
  await page.getByRole('button', { name: 'Reset all settings…' }).click();
  const confirm = page.getByRole('dialog').getByRole('button', { name: 'Reset all' });
  await expect(confirm).toBeVisible();
  await page.mouse.move(0, 0);
  const confirmAccent = await backgroundOf(confirm);
  await confirm.hover();
  await expect.poll(() => confirm.evaluate((node) => node.matches(':hover'))).toBe(true);
  expect(await backgroundOf(confirm)).toBe(confirmAccent);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  // The primary button of the restart bar keeps its accent under the pointer.
  await language.selectOption('de');
  const restart = page.getByRole('button', { name: 'Restart now' });
  await page.mouse.move(0, 0);
  const accent = await backgroundOf(restart);
  await restart.hover();
  await expect.poll(() => restart.evaluate((node) => node.matches(':hover'))).toBe(true);
  expect(await backgroundOf(restart)).toBe(accent);
});
