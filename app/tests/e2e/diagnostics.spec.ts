import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { launch, shellState, waitForPage, type Browser } from './harness.ts';
import { MachinePolicies } from './machine-policies.ts';

const brand = JSON.parse(readFileSync(new URL('../../../brand.json', import.meta.url), 'utf8')) as {
  readonly slug: string;
};
const managedFolder = `/etc/${brand.slug}/policies/managed`;
const recommendedFolder = `/etc/${brand.slug}/policies/recommended`;
/** The value of a sensitive policy, which no page and no report may show. */
const secret = 'e2e-secret-servers.example.com';

/** Runs a command as the administrator, who may change policies of the system. */
function asAdministrator(
  command: string,
  args: readonly string[],
  input?: string | Uint8Array,
): void {
  const root = process.getuid?.() === 0;
  execFileSync(root ? command : 'sudo', root ? [...args] : ['-n', command, ...args], {
    input,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

/** Opens the diagnostics page from the address bar. */
async function openDiagnostics(browser: Browser): Promise<Page> {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill('app://diagnostics');
  await address.press('Enter');
  return waitForPage(browser, (url) => url.startsWith('app://diagnostics'));
}

/** What a label of a list on the page says, such as `Chromium`. */
function valueOf(page: Page, label: string): ReturnType<Page['locator']> {
  return page.locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('+ dd');
}

/**
 * Makes the browser answer with this state when the page asks for the updater, which a test
 * build keeps off. The page asks every 3 seconds.
 */
async function answerUpdates(browser: Browser, updates: Record<string, unknown>): Promise<void> {
  await browser.main.evaluate(({ ipcMain }, answer) => {
    ipcMain.removeHandler('diagnostics.updates');
    ipcMain.handle('diagnostics.updates', () => answer);
  }, updates);
}

test('shows the versions and the folders of the browser', async () => {
  const browser = await launch();
  try {
    const page = await openDiagnostics(browser);
    await expect(page.getByRole('heading', { level: 1, name: 'Diagnostics' })).toBeVisible();
    const versions = await browser.main.evaluate(({ app }) => ({
      app: app.getVersion(),
      ...process.versions,
      system: process.getSystemVersion(),
    }));
    await expect(valueOf(page, 'Browser')).toHaveText(versions.app);
    await expect(valueOf(page, 'Electron')).toHaveText(versions.electron ?? '');
    await expect(valueOf(page, 'Chromium')).toHaveText(versions.chrome ?? '');
    await expect(valueOf(page, 'Node.js')).toHaveText(versions.node);
    await expect(valueOf(page, 'V8')).toHaveText(versions.v8);
    await expect(valueOf(page, 'Update channel')).toHaveText(/^(stable|beta)$/);
    await expect(valueOf(page, 'Operating system')).toContainText(
      `${process.platform} ${versions.system} (${process.arch})`,
    );
    await expect(valueOf(page, 'Profile folder')).toHaveText(join(browser.profile, 'data'));
    await expect(valueOf(page, 'Logs')).toHaveText(join(browser.profile, 'data', 'logs'));
    if (process.platform === 'linux') {
      await expect(page.getByText(managedFolder, { exact: true })).toBeVisible();
      await expect(page.getByText(recommendedFolder, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: 'Updates' })).toBeVisible();
  } finally {
    await browser.close();
  }
});

test('says that the updater has not checked yet, and names the time of a check only when it is known', async () => {
  const browser = await launch();
  try {
    const page = await openDiagnostics(browser);
    const feed = { channel: 'beta', customFeed: false, feed: 'https://astela.example' };
    const lastCheck = page.locator('dt', { hasText: /^Last check$/ });
    // Before its first check, the updater is idle, as it is after a check that found nothing.
    await answerUpdates(browser, { state: 'idle', ...feed });
    await expect(valueOf(page, 'State')).toHaveText(
      'The browser has not checked for updates yet.',
      { timeout: 10_000 },
    );
    await expect(lastCheck).toHaveCount(0);
    // A check found this update, but the state of the updater carries no time then.
    await answerUpdates(browser, { state: 'ready', version: '0.1.0-beta.9', ...feed });
    await expect(valueOf(page, 'State')).toHaveText(
      'Version 0.1.0-beta.9 is ready and installs when the browser quits.',
      { timeout: 10_000 },
    );
    await expect(lastCheck).toHaveCount(0);
    await answerUpdates(browser, {
      state: 'idle',
      lastCheckAt: Date.UTC(2026, 11, 8, 9, 30),
      ...feed,
    });
    await expect(valueOf(page, 'State')).toHaveText('Up to date.', { timeout: 10_000 });
    await expect(valueOf(page, 'Last check')).toContainText('2026');
  } finally {
    await browser.close();
  }
});

test.describe('policies of a Linux policy file', () => {
  test.skip(process.platform !== 'linux', 'Uses the policy files of Linux');
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');

  const managed = new MachinePolicies('e2e-diag-managed');
  const invalid = `${managedFolder}/e2e-diag-invalid.json`;
  const deep = `${managedFolder}/e2e-diag-deep.json`;
  const latin1 = `${managedFolder}/e2e-diag-latin1.json`;
  const exported = `${managedFolder}/e2e-diag-export.json`;
  const madeRecommended = !existsSync(recommendedFolder);

  test.afterEach(() => {
    try {
      asAdministrator('rm', [
        '-f',
        invalid,
        deep,
        latin1,
        exported,
        `${recommendedFolder}/e2e-diag-recommended.json`,
      ]);
      if (madeRecommended) asAdministrator('rmdir', [recommendedFolder]);
    } catch {
      // Another file keeps the folder.
    }
    managed.remove();
  });

  test('lists the policies with source, level and status, hides sensitive values and shows a file that cannot be read', async () => {
    managed.set({ ShowHomeButton: true, UpdatePolicy: 0, AuthServerAllowlist: secret });
    asAdministrator('mkdir', ['-p', recommendedFolder]);
    asAdministrator(
      'tee',
      [`${recommendedFolder}/e2e-diag-recommended.json`],
      JSON.stringify({ AuthServerAllowlist: secret, ShowHomeButton: false }),
    );
    asAdministrator('tee', [invalid], `{ "ShowHomeButton": true,\n  "Other": }\n`);
    const browser = await launch();
    try {
      const page = await openDiagnostics(browser);
      const row = (name: string): ReturnType<Page['getByRole']> =>
        page.getByRole('row', { name: new RegExp(`^${name} `) });

      const home = row('ShowHomeButton').first();
      await expect(home).toContainText('true');
      await expect(home).toContainText(`${managedFolder}/e2e-diag-managed.json`);
      await expect(home).toContainText('Mandatory');
      await expect(home).toContainText('Applied');
      // The same policy as a recommended value is ignored while the mandatory value applies.
      const recommendedHome = page
        .getByRole('row', { name: /Recommended/ })
        .filter({ hasText: 'ShowHomeButton' });
      await expect(recommendedHome).toContainText('false');
      await expect(recommendedHome).toContainText(
        'Ignored: a value with higher precedence applies',
      );

      // The sensitive policy shows no value, in the managed file or in the recommended one,
      // where it does not apply at all.
      const sensitive = row('AuthServerAllowlist');
      await expect(sensitive).toHaveCount(2);
      await expect(sensitive.first()).toContainText('Hidden');
      await expect(sensitive.first()).toContainText('Applied');
      await expect(sensitive.last()).toContainText(
        'Ignored: the policy can only be set as mandatory',
      );
      await expect(page.getByText(secret)).toHaveCount(0);

      await expect(
        page.getByRole('heading', { name: 'Sources that could not be read' }),
      ).toBeVisible();
      const problem = page.getByRole('row', { name: new RegExp(invalid) });
      await expect(problem).toContainText(/Invalid JSON at line 2, column \d+/);

      // The policy `UpdatePolicy` turns the updater off, which the page states once the
      // updater, which starts a little later, is there.
      await expect(page.getByText('Updates are turned off by a policy.')).toBeVisible({
        timeout: 20_000,
      });
      await expect(valueOf(page, 'Update feed')).toContainText('https://');

      // After the administrator fixes the file, the button reads the policies again.
      asAdministrator('rm', ['-f', invalid]);
      await page.getByRole('button', { name: 'Reload policies' }).click();
      await expect(
        page.getByRole('heading', { name: 'Sources that could not be read' }),
      ).toHaveCount(0);
      await expect(page.getByText('The policies were read again.')).toBeVisible();
    } finally {
      await browser.close();
    }
  });

  test('starts with policy files that it cannot read, lists them with the reason and applies the others', async () => {
    managed.set({ ShowHomeButton: true });
    // Nested deeper than the browser compares and stores values, and saved as Latin-1.
    asAdministrator(
      'tee',
      [deep],
      `{ "URLBlocklist": ${'['.repeat(9_999)}${']'.repeat(9_999)} }\n`,
    );
    asAdministrator(
      'tee',
      [latin1],
      Buffer.from('{ "HomepageLocation": "https://straße.example/" }\n', 'latin1'),
    );
    const browser = await launch();
    try {
      const page = await openDiagnostics(browser);
      await expect(page.getByRole('row', { name: /^ShowHomeButton / }).first()).toContainText(
        'Applied',
      );
      await expect(page.getByRole('row', { name: new RegExp(deep) })).toContainText(
        'The JSON is nested more than 200 levels deep',
      );
      await expect(page.getByRole('row', { name: new RegExp(latin1) })).toContainText(
        'The file is not UTF-8',
      );
      await expect(page.getByRole('row', { name: /^HomepageLocation / })).toHaveCount(0);
    } finally {
      await browser.close();
    }
  });

  test('starts with a policy file of more policies than a call takes arguments, and applies the others', async () => {
    managed.set({ BookmarkBarEnabled: true });
    // A data export placed in the folder by mistake.
    const keys = Array.from({ length: 300_000 }, (_, i) => `"Unknown${i}": ${i}`);
    asAdministrator('tee', [exported], `{ ${keys.join(', ')} }\n`);
    const browser = await launch();
    try {
      await expect.poll(async () => (await shellState(browser.shell)).bookmarksBar).not.toBe(null);
    } finally {
      await browser.close();
    }
  });

  test('copies a redacted report as text', async () => {
    managed.set({ ShowHomeButton: true, AuthServerAllowlist: secret });
    // A home folder that holds the profile, so that the report has paths with the account.
    const home = join(mkdtempSync(join(tmpdir(), 'e2e-diag-home-')), 'ada-home');
    const profile = join(home, 'profile');
    mkdirSync(profile, { recursive: true });
    const browser = await launch([], { profile, env: { HOME: home } });
    try {
      const page = await openDiagnostics(browser);
      await expect(page.getByRole('row', { name: /^ShowHomeButton / })).toBeVisible();
      await expect(valueOf(page, 'Profile folder')).toHaveText(join(profile, 'data'));
      await page.getByRole('button', { name: 'Copy as text' }).click();
      await expect(page.getByRole('status')).toContainText('Copied to the clipboard.');
      const report = await browser.main.evaluate(({ clipboard }) => clipboard.readText());
      expect(report).toContain('## Version');
      expect(report).toContain('ShowHomeButton = true');
      expect(report).toContain('AuthServerAllowlist = (hidden)');
      expect(report).toContain('Profile folder: ~/profile/data');
      expect(report).toContain(`Policy source: ${managedFolder}`);
      expect(report).not.toContain(secret);
      expect(report).not.toContain(home);
      expect(report).not.toContain('ada-home');
      expect(report).not.toMatch(new RegExp(`[\\\\/]${userInfo().username}(?:[\\\\/]|$)`, 'm'));
    } finally {
      await browser.close();
      rmSync(join(home, '..'), { recursive: true, force: true });
    }
  });
});
