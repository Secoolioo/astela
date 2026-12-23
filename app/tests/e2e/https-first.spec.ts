import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { FixtureServer, launch, shellState, waitForPage, type Browser } from './harness.ts';
import { selfSignedCertificate } from './tls.ts';

const server = new FixtureServer();

test.beforeAll(async () => {
  await server.start();
});
test.afterAll(async () => {
  await server.stop();
});

/**
 * Leads a name of the test to a server on this computer, on every port. A proxy of the
 * environment would not know the name, so the browser connects directly.
 */
const mapTo = (name: string, port: number | string): string[] => [
  `--host-resolver-rules=MAP ${name} 127.0.0.1:${String(port)}`,
  '--no-proxy-server',
];

/** The port of the fixture server, which serves only insecure addresses. */
const insecurePort = (): string => new URL(server.origin).port;

async function open(browser: Browser, url: string): Promise<void> {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill(url);
  await address.press('Enter');
}

/** The address that the active tab shows. */
async function shownAddress(browser: Browser): Promise<string | undefined> {
  const state = await shellState(browser.shell);
  return state.tabs.find((tab) => tab.id === state.activeTabId)?.url;
}

/**
 * Runs a test with a server of sites without a secure connection, which the names of the test
 * under `astela-e2e.net` lead to: `/moved` sends a page to the page of `other.astela-e2e.net`,
 * `/links` links to the page of `plain.astela-e2e.net`, and any other path gives a page with the
 * name of its site.
 */
async function withSites(run: (browser: Browser, links: string) => Promise<void>): Promise<void> {
  const sites = createServer((request, response) => {
    if (request.url === '/moved') {
      response.writeHead(301, { Location: 'http://other.astela-e2e.net/page' });
      response.end();
      return;
    }
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/links') {
      response.end(
        '<!doctype html><title>Links</title><a href="http://plain.astela-e2e.net/page">Plain page</a>',
      );
      return;
    }
    const site = (request.headers.host ?? '').replace(/:\d+$/, '');
    response.end(`<!doctype html><title>Page of ${site}</title><h1>Page of ${site}</h1>`);
  });
  await new Promise<void>((done) => sites.listen(0, '127.0.0.1', done));
  const { port } = sites.address() as AddressInfo;
  const browser = await launch(mapTo('*.astela-e2e.net', port));
  try {
    // The address of this computer has no secure version to try.
    await run(browser, `http://127.0.0.1:${String(port)}/links`);
  } finally {
    await browser.close();
    await new Promise<void>((done) => sites.close(() => done()));
  }
}

test('warns before a site without a secure connection and continues only when asked', async () => {
  // The name leads to the fixture server on every port, so its secure address does not load.
  const browser = await launch(mapTo('plain.astela-e2e.net', insecurePort()));
  try {
    await open(browser, 'http://plain.astela-e2e.net/index.html');
    const problem = browser.shell.getByRole('region', {
      name: 'This site has no secure connection',
    });
    // On Windows, the secure attempt can run until HTTPS-First gives it up after 10 seconds.
    await expect(problem).toBeVisible({ timeout: 15_000 });
    await expect(problem).toContainText(
      'plain.astela-e2e.net does not support a secure connection',
    );
    // The address bar shows the address that was asked for, not the secure one that failed.
    await expect(
      browser.shell.getByRole('textbox', { name: 'Address and search bar' }),
    ).toHaveValue('http://plain.astela-e2e.net/index.html');
    await problem.getByRole('button', { name: 'Continue to plain.astela-e2e.net' }).click();
    await expect(problem).toBeHidden();
    const page = await waitForPage(
      browser,
      (url) => url === 'http://plain.astela-e2e.net/index.html',
    );
    await expect(page).toHaveTitle('Fixture home');
    // The site keeps its insecure address for the rest of the session.
    await open(browser, 'http://plain.astela-e2e.net/second.html');
    await waitForPage(browser, (url) => url === 'http://plain.astela-e2e.net/second.html');
    await expect(problem).toBeHidden();
  } finally {
    await browser.close();
  }
});

test('continues to the source of a page when the tab was asked for its source', async () => {
  const browser = await launch(mapTo('plain.astela-e2e.net', insecurePort()));
  try {
    const source = 'view-source:http://plain.astela-e2e.net/index.html';
    await open(browser, source);
    const problem = browser.shell.getByRole('region', {
      name: 'This site has no secure connection',
    });
    await expect(problem).toBeVisible({ timeout: 15_000 });
    await problem.getByRole('button', { name: 'Continue to plain.astela-e2e.net' }).click();
    await expect(problem).toBeHidden();
    // The tab shows the source that was asked for, not the page, whose scripts would run.
    await expect.poll(() => shownAddress(browser)).toBe(source);
    const page = await waitForPage(
      browser,
      (url) => url === 'http://plain.astela-e2e.net/index.html',
    );
    await expect(page.locator('body')).toContainText('<title>Fixture home</title>');
    await expect(page.getByRole('heading', { name: 'Fixture home' })).toHaveCount(0);
  } finally {
    await browser.close();
  }
});

test('continues to the source of a page that a redirect led to another site', async () => {
  await withSites(async (browser) => {
    await open(browser, 'view-source:http://plain.astela-e2e.net/moved');
    const problem = browser.shell.getByRole('region', {
      name: 'This site has no secure connection',
    });
    await expect(problem).toBeVisible({ timeout: 15_000 });
    await problem.getByRole('button', { name: 'Continue to plain.astela-e2e.net' }).click();
    // The source of the first site sends the tab to the other site, which has no secure
    // connection either.
    const continueOther = problem.getByRole('button', { name: 'Continue to other.astela-e2e.net' });
    await expect(continueOther).toBeVisible({ timeout: 15_000 });
    await continueOther.click();
    await expect(problem).toBeHidden();
    // The tab shows the source of the page that the redirect led to, whose scripts do not run.
    await expect
      .poll(() => shownAddress(browser))
      .toBe('view-source:http://other.astela-e2e.net/page');
    const page = await waitForPage(browser, (url) => url === 'http://other.astela-e2e.net/page');
    await expect(page.locator('body')).toContainText('<title>Page of other.astela-e2e.net</title>');
    await expect(page.getByRole('heading', { name: 'Page of other.astela-e2e.net' })).toHaveCount(
      0,
    );
  });
});

test('continues to the page of a link after a warning for the source of that page', async () => {
  await withSites(async (browser, links) => {
    await open(browser, links);
    const before = await waitForPage(browser, (url) => url === links);
    await open(browser, 'view-source:http://plain.astela-e2e.net/page');
    const problem = browser.shell.getByRole('region', {
      name: 'This site has no secure connection',
    });
    await expect(problem).toBeVisible({ timeout: 15_000 });
    await problem.getByRole('button', { name: 'Go back' }).click();
    await expect(problem).toBeHidden();
    await expect.poll(() => shownAddress(browser)).toBe(links);
    // The link asks for the page, not for its source.
    await before.getByRole('link', { name: 'Plain page' }).click();
    await expect(problem).toBeVisible({ timeout: 15_000 });
    await problem.getByRole('button', { name: 'Continue to plain.astela-e2e.net' }).click();
    await expect(problem).toBeHidden();
    await expect.poll(() => shownAddress(browser)).toBe('http://plain.astela-e2e.net/page');
    const page = await waitForPage(browser, (url) => url === 'http://plain.astela-e2e.net/page');
    await expect(page.getByRole('heading', { name: 'Page of plain.astela-e2e.net' })).toBeVisible();
  });
});

test('loads the secure address of a site that has one', async () => {
  const secure = createSecureServer(selfSignedCertificate(), (_request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Secure</title><p>Loaded securely</p>');
  });
  await new Promise<void>((done) => secure.listen(0, '127.0.0.1', done));
  const { port } = secure.address() as AddressInfo;
  // Without the upgrade, the secure server gets an insecure request and fails.
  const browser = await launch(mapTo('secure.astela-e2e.net', port));
  try {
    // The test's certificate is not trusted; the session of web pages accepts it for this name
    // only, so that the test is about the upgrade.
    await browser.main.evaluate(({ session }) => {
      session
        .fromPartition('persist:default')
        .setCertificateVerifyProc((request, callback) =>
          callback(request.hostname === 'secure.astela-e2e.net' ? 0 : -3),
        );
    });
    await open(browser, 'http://secure.astela-e2e.net/page');
    const page = await waitForPage(browser, (url) => url === 'https://secure.astela-e2e.net/page');
    await expect(page.getByText('Loaded securely')).toBeVisible();
  } finally {
    await browser.close();
    await new Promise<void>((done) => secure.close(() => done()));
  }
});

test('loads insecure addresses as they are when the setting is off', async () => {
  const browser = await launch(mapTo('plain.astela-e2e.net', insecurePort()), {
    settings: { 'privacy.httpsFirst': false },
  });
  try {
    await open(browser, 'http://plain.astela-e2e.net/index.html');
    const page = await waitForPage(
      browser,
      (url) => url === 'http://plain.astela-e2e.net/index.html',
    );
    await expect(page).toHaveTitle('Fixture home');
  } finally {
    await browser.close();
  }
});
