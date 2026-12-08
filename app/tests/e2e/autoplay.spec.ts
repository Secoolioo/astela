import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  chooseMenuItem,
  FixtureServer,
  launch,
  menuCount,
  recordMenus,
  waitForPage,
  type Browser,
} from './harness.ts';

// Playwright's trace reads the title of each page as it loads, by a script that it runs with a
// user gesture. That gives the page the user activation of a click, which these tests check that
// a page lacks before a click on it, so they keep no trace.
test.use({ trace: 'off' });

const server = new FixtureServer();
let browser: Browser;

test.beforeAll(async () => {
  await server.start();
});
test.afterAll(async () => {
  await server.stop();
});
test.beforeEach(async () => {
  browser = await launch();
});
test.afterEach(async () => {
  await browser.close();
});

async function navigate(input: string): Promise<void> {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill(input);
  await address.press('Enter');
}

/** What a page of the autoplay fixture could start, and whether its tab plays sound. */
interface AutoplayReport {
  readonly context: string;
  readonly play: string;
  readonly autoPaused: boolean;
  readonly autoTime: number;
  readonly activated: boolean;
  readonly audible: boolean;
}

/**
 * Reads what a page of the autoplay fixture could start, from the browser process and without
 * a user gesture, which a script of Playwright would give the page.
 * @param url - The address of the page.
 */
function autoplayReport(url: string): Promise<AutoplayReport | undefined> {
  return browser.main.evaluate(async ({ webContents }, address) => {
    const contents = webContents.getAllWebContents().find((page) => page.getURL() === address);
    if (contents === undefined) return undefined;
    const report = (await contents.executeJavaScript('window.report()', false)) as object;
    return { ...report, audible: contents.isCurrentlyAudible() } as AutoplayReport;
  }, url);
}

/**
 * Runs a script in a page of the autoplay fixture without a user gesture, such as one that
 * starts a video, or reads when the page's video with the autoplay attribute started.
 * @param url - The address of the page.
 * @param script - The script, whose value the page gives back.
 */
function inAutoplayPage(url: string, script: string): Promise<unknown> {
  return browser.main.evaluate(
    ({ webContents }, { address, code }) =>
      webContents
        .getAllWebContents()
        .find((page) => page.getURL() === address)
        ?.executeJavaScript(code, false),
    { address: url, code: script },
  );
}

/**
 * Makes the browser hand every page its preferences anew, as Chromium does when the theme of
 * the system changes, with the theme as it was.
 */
async function refreshPreferences(): Promise<void> {
  await browser.main.evaluate(async ({ nativeTheme }) => {
    const before = nativeTheme.themeSource;
    nativeTheme.themeSource = nativeTheme.shouldUseDarkColors ? 'light' : 'dark';
    await new Promise((done) => setTimeout(done, 300));
    nativeTheme.themeSource = before;
    await new Promise((done) => setTimeout(done, 300));
  });
}

const silent = {
  context: 'suspended',
  play: 'NotAllowedError',
  autoPaused: true,
  autoTime: 0,
  activated: false,
};

/** Whether the video of a media document plays, as a script of the document reads it. */
const playing =
  "!document.querySelector('video').paused && document.querySelector('video').currentTime > 0";

/** Whether the video of a media document has all that it needs to play. */
const ready = "document.querySelector('video')?.readyState === HTMLMediaElement.HAVE_ENOUGH_DATA";

/** Whether the video of a media document played at all, also one that has ended. */
const played = "document.querySelector('video').played.length > 0";

/** Whether the video of a media document waits, paused before it ever played. */
const waiting = `document.querySelector('video').paused && !(${played})`;

/** The chip of the pop-up blocker for one window that it blocked. */
function popupBlocked(): Locator {
  return browser.shell.getByRole('button', { name: 'Pop-up blocked', exact: true });
}

/**
 * Opens a link in a new tab in the background from the menu of the link, as people do, which
 * loads the tab's page without a click on it.
 * @param page - The page that gets the link.
 * @param href - The address of the link.
 */
async function openFromMenu(page: Page, href: string): Promise<void> {
  await page.evaluate((address) => {
    const link = document.createElement('a');
    link.id = 'clip';
    link.href = address;
    link.textContent = 'Clip';
    document.body.append(link);
  }, href);
  await recordMenus(browser);
  const menus = await menuCount(browser);
  await page.click('#clip', { button: 'right' });
  await expect.poll(() => menuCount(browser)).toBe(menus + 1);
  await chooseMenuItem(browser, [
    process.platform === 'darwin' ? 'Open Link in New Tab' : 'Open link in new tab',
  ]);
}

test('lets pages play sound only after a click on them, also pages that they open', async () => {
  const url = `${server.origin}/autoplay.html`;
  await navigate(url);
  await expect(browser.shell.getByRole('tab', { name: 'Fixture autoplay' })).toBeVisible();
  // Nothing touches the page for three seconds, in which a page could start its sound.
  await new Promise((done) => setTimeout(done, 3000));
  expect(await autoplayReport(url)).toEqual({ ...silent, audible: false });
  const page = await waitForPage(browser, (address) => address === url);
  await page.click('h1');
  await expect.poll(async () => (await autoplayReport(url))?.context).toBe('running');
  await expect.poll(async () => (await autoplayReport(url))?.audible).toBe(true);

  // A page of another site that the click opened gets no sound, as in Chrome.
  const other = `${url.replace('127.0.0.1', 'localhost')}?opened=localhost`;
  await page.click('#other');
  await expect(browser.shell.getByRole('tab')).toHaveCount(2);
  await expect.poll(async () => (await autoplayReport(other))?.play).not.toBe('pending');
  // Its video with the autoplay attribute has all it needs to play, and stays paused.
  const enough = "document.getElementById('auto').readyState === HTMLMediaElement.HAVE_ENOUGH_DATA";
  await expect.poll(() => inAutoplayPage(other, enough)).toBe(true);
  await new Promise((done) => setTimeout(done, 500));
  const started = async (): Promise<string> =>
    JSON.stringify(await inAutoplayPage(other, 'window.timeline'));
  expect(await autoplayReport(other), await started()).toEqual({ ...silent, audible: false });
  // The page keeps the rule also once the browser hands the pages their preferences anew, as
  // for a change of the system's theme: a page that a page opens has those of a tab.
  await refreshPreferences();
  const playAgain =
    "document.getElementById('played').play().then(() => 'resolved', (error) => error.name)";
  expect(await inAutoplayPage(other, playAgain), await started()).toBe('NotAllowedError');
  expect(await autoplayReport(other), await started()).toEqual({ ...silent, audible: false });

  // A page of the same site that a click opened may play sound, as in Chrome.
  await browser.shell.getByRole('tab', { name: 'Fixture autoplay' }).first().click();
  const same = `${url}?opened=127.0.0.1`;
  await page.click('#same');
  await expect(browser.shell.getByRole('tab')).toHaveCount(3);
  await expect.poll(async () => (await autoplayReport(same))?.play).toBe('resolved');
  await expect.poll(async () => (await autoplayReport(same))?.context).toBe('running');
});

test('plays a video or a sound file that a tab shows by itself, once the tab shows, as Chrome does', async () => {
  const clip = `${server.origin}/clip.webm`;
  await navigate(clip);
  await expect.poll(() => inAutoplayPage(clip, playing)).toBe(true);
  const audible = (): Promise<boolean> =>
    browser.main.evaluate(
      ({ webContents }, address) =>
        webContents
          .getAllWebContents()
          .find((page) => page.getURL() === address)
          ?.isCurrentlyAudible() ?? false,
      clip,
    );
  await expect.poll(audible).toBe(true);

  // A file that opens in a tab in the background, such as from the menu of a link, waits until
  // its tab shows, as in Chrome.
  const url = `${server.origin}/autoplay.html`;
  const background = `${clip.replace('127.0.0.1', 'localhost')}?background`;
  await navigate(url);
  await openFromMenu(await waitForPage(browser, (address) => address === url), background);
  await expect(browser.shell.getByRole('tab')).toHaveCount(2);
  await expect.poll(() => inAutoplayPage(background, ready)).toBe(true);
  await new Promise((done) => setTimeout(done, 500));
  expect(await inAutoplayPage(background, "document.querySelector('video').paused")).toBe(true);
  await browser.shell.getByRole('tab').nth(1).click();
  await expect.poll(() => inAutoplayPage(background, playing)).toBe(true);
});

test('holds a video file that a middle click opens in a tab in the background until the tab shows', async () => {
  const url = `${server.origin}/media-opener.html`;
  await navigate(url);
  const page = await waitForPage(browser, (address) => address === url);
  // A link of the same site, whose click would let the file play sound at once.
  await page.click('#clip', { button: 'middle' });
  await expect(browser.shell.getByRole('tab')).toHaveCount(2);
  await expect(browser.shell.getByRole('tab', { selected: true })).toHaveText(
    'Fixture media opener',
  );
  const clip = `${server.origin}/clip.webm`;
  await expect.poll(() => inAutoplayPage(clip, ready)).toBe(true);
  await new Promise((done) => setTimeout(done, 500));
  expect(await inAutoplayPage(clip, waiting)).toBe(true);
  await browser.shell.getByRole('tab').nth(1).click();
  await expect.poll(() => inAutoplayPage(clip, playing)).toBe(true);
});

test('plays a video file from the time that its address names, as Chrome does', async () => {
  // The video goes to that time as it loads, before it plays.
  const clip = `${server.origin}/clip.webm#t=1`;
  await navigate(clip);
  const fromThere = "document.querySelector('video').played.start(0) > 0.5";
  await expect.poll(() => inAutoplayPage(clip, `${played} && ${fromThere}`)).toBe(true);

  // In a tab in the background, the video is at that time already when its tab shows.
  const url = `${server.origin}/autoplay.html`;
  const background = `${server.origin.replace('127.0.0.1', 'localhost')}/clip.webm?later#t=1`;
  await navigate(url);
  await openFromMenu(await waitForPage(browser, (address) => address === url), background);
  await expect(browser.shell.getByRole('tab')).toHaveCount(2);
  const atTime = "document.querySelector('video').currentTime > 0.5";
  await expect.poll(() => inAutoplayPage(background, `${ready} && ${atTime}`)).toBe(true);
  expect(await inAutoplayPage(background, waiting)).toBe(true);
  await browser.shell.getByRole('tab').nth(1).click();
  await expect.poll(() => inAutoplayPage(background, `${played} && ${fromThere}`)).toBe(true);
});

test('plays a sound file that its server calls an Ogg file, as Chrome does', async () => {
  const tone = `${server.origin}/tone.ogg`;
  await navigate(tone);
  const ogg = "document.contentType === 'application/ogg'";
  await expect.poll(() => inAutoplayPage(tone, `${ogg} && ${played}`)).toBe(true);
});

test('gives the page that a video file sends its tab on to no activation', async () => {
  // The next page comes only after the browser could have started the file in it.
  const release = server.hold('after-media.html');
  try {
    const start = `${server.origin}/index.html`;
    await navigate(start);
    // A page that nobody touched opens a file whose server sends the tab on at once.
    const open = "location.href = '/clip.webm?refresh=/after-media.html'; 'opened'";
    await expect.poll(() => inAutoplayPage(start, open)).toBe('opened');
    await expect
      .poll(() => server.requests.some((request) => request.path === '/after-media.html'))
      .toBe(true);
    await new Promise((done) => setTimeout(done, 1000));
  } finally {
    release();
  }
  const next = `${server.origin}/after-media.html`;
  await expect
    .poll(() => inAutoplayPage(next, "window.report.play !== 'pending'"), { timeout: 10_000 })
    .toBe(true);
  // Without an activation, the page can neither open a window nor play sound.
  expect(await inAutoplayPage(next, 'window.report')).toEqual({
    active: false,
    sticky: false,
    opened: 'blocked',
    play: 'NotAllowedError',
  });
  await expect(popupBlocked()).toBeVisible();
  await expect(browser.shell.getByRole('tab')).toHaveCount(1);
});

test('lets no page open windows through a video file that it opened', async () => {
  const url = `${server.origin}/media-opener.html`;
  await navigate(url);
  const page = await waitForPage(browser, (address) => address === url);
  // The click lets the page open the file, which may play sound, and nothing more.
  await page.click('#open');
  await expect(browser.shell.getByRole('tab')).toHaveCount(2);
  await expect
    .poll(() => inAutoplayPage(url, "window.report.opened !== 'pending'"), { timeout: 10_000 })
    .toBe(true);
  expect(await inAutoplayPage(url, 'window.report')).toEqual({
    active: false,
    sticky: false,
    opened: 'blocked',
  });
  await expect(popupBlocked()).toBeVisible();
  await expect(browser.shell.getByRole('tab')).toHaveCount(2);
  await expect.poll(() => inAutoplayPage(`${server.origin}/clip.webm`, played)).toBe(true);
});
