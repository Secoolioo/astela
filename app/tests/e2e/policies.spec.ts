import { expect, test, type Page } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import {
  chooseMenuItem,
  FixtureServer,
  launch,
  overlayAttached,
  overlayPage,
  pressNative,
  recordMenus,
  shellState,
  waitForPage,
  type Browser,
} from './harness.ts';
import { selfSignedCertificate } from './tls.ts';

/** The names under which the systems keep the browser's policies. */
const brand = JSON.parse(readFileSync(new URL('../../../brand.json', import.meta.url), 'utf8')) as {
  readonly productName: string;
  readonly slug: string;
  readonly appId: string;
};
const linuxFile = `/etc/${brand.slug}/policies/managed/e2e-focus.json`;
const macFile = `/Library/Managed Preferences/${brand.appId}.plist`;
const windowsKey = `HKCU\\SOFTWARE\\Policies\\${brand.productName}`;

/** Runs a command as the administrator, who may change policies of the system. */
function asAdministrator(command: string, args: readonly string[], input?: string): void {
  const root = process.getuid?.() === 0;
  execFileSync(root ? command : 'sudo', root ? [...args] : ['-n', command, ...args], {
    input,
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

/** Turns the bookmarks bar on by a mandatory policy, as an administrator does. */
function showBookmarksBarByPolicy(): void {
  if (process.platform === 'win32') {
    execFileSync('reg', [
      'add',
      windowsKey,
      '/v',
      'BookmarkBarEnabled',
      '/t',
      'REG_DWORD',
      '/d',
      '1',
      '/f',
    ]);
  } else if (process.platform === 'darwin') {
    asAdministrator('mkdir', ['-p', '/Library/Managed Preferences']);
    asAdministrator(
      'tee',
      [macFile],
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
        '<plist version="1.0"><dict><key>BookmarkBarEnabled</key><true/></dict></plist>\n',
    );
    asAdministrator('chmod', ['644', macFile]);
  } else {
    asAdministrator('mkdir', ['-p', linuxFile.slice(0, linuxFile.lastIndexOf('/'))]);
    asAdministrator('tee', [linuxFile], '{ "BookmarkBarEnabled": true }\n');
  }
}

function removePolicy(): void {
  try {
    if (process.platform === 'win32') {
      execFileSync('reg', ['delete', windowsKey, '/v', 'BookmarkBarEnabled', '/f'], {
        stdio: 'ignore',
      });
    } else {
      asAdministrator('rm', ['-f', process.platform === 'darwin' ? macFile : linuxFile]);
    }
  } catch {
    // Nothing was set.
  }
}

test('reads the policies again when a window gets the focus', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const browser = await launch();
  try {
    expect((await shellState(browser.shell)).bookmarksBar).toBe(null);
    showBookmarksBarByPolicy();
    await browser.main.evaluate(({ BaseWindow }) => {
      BaseWindow.getAllWindows()[0]?.emit('focus');
    });
    await expect.poll(async () => (await shellState(browser.shell)).bookmarksBar).not.toBe(null);
  } finally {
    removePolicy();
    await browser.close();
  }
});

test('keeps the policies of a file that can no longer be read, while the other files apply', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  test.skip(process.platform !== 'linux', 'Uses the policy folder of Linux');
  const folder = `/etc/${brand.slug}/policies/managed`;
  const other = `${folder}/e2e-unread-a.json`;
  const unread = `${folder}/e2e-unread-b.json`;
  asAdministrator('mkdir', ['-p', folder]);
  asAdministrator('tee', [other], '{ "SleepingTabsEnabled": false }\n');
  asAdministrator('tee', [unread], '{ "BookmarkBarEnabled": true }\n');
  const browser = await launch();
  try {
    await expect.poll(async () => (await shellState(browser.shell)).bookmarksBar).not.toBe(null);
    // The file becomes a link whose target is gone; the other file still reads.
    asAdministrator('ln', ['-sfn', `${folder}/e2e-unread-gone.json`, unread]);
    await browser.main.evaluate(({ BaseWindow }) => {
      BaseWindow.getAllWindows()[0]?.emit('focus');
    });
    await expect
      .poll(() =>
        logRecords(browser.profile).some(
          (record) =>
            record.message === 'Policy source could not be read' &&
            record.fields?.['source'] === unread,
        ),
      )
      .toBe(true);
    expect((await shellState(browser.shell)).bookmarksBar).not.toBe(null);
  } finally {
    asAdministrator('rm', ['-f', other, unread]);
    await browser.close();
  }
});

/** Policies that a test sets, by name, as an administrator does. */
type PolicyValues = Readonly<Record<string, boolean | number | string>>;

const sleepFile = `/etc/${brand.slug}/policies/managed/e2e-sleep.json`;

/**
 * Sets mandatory policies of the system: in the registry, the managed preferences or a file.
 * @param values - The policies.
 * @param file - The file of the policies on Linux.
 */
function setPolicies(values: PolicyValues, file = sleepFile): void {
  if (process.platform === 'win32') {
    for (const [name, value] of Object.entries(values)) {
      const text = typeof value === 'string';
      execFileSync('reg', [
        'add',
        windowsKey,
        '/v',
        name,
        '/t',
        text ? 'REG_SZ' : 'REG_DWORD',
        '/d',
        text ? value : String(Number(value)),
        '/f',
      ]);
    }
  } else if (process.platform === 'darwin') {
    const entries = Object.entries(values)
      .map(([name, value]) => `<key>${name}</key>${plistValue(value)}`)
      .join('');
    asAdministrator('mkdir', ['-p', '/Library/Managed Preferences']);
    asAdministrator(
      'tee',
      [macFile],
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
        `<plist version="1.0"><dict>${entries}</dict></plist>\n`,
    );
    asAdministrator('chmod', ['644', macFile]);
  } else {
    asAdministrator('mkdir', ['-p', file.slice(0, file.lastIndexOf('/'))]);
    asAdministrator('tee', [file], `${JSON.stringify(values)}\n`);
  }
}

/**
 * Removes the policies that a test set.
 * @param values - The policies.
 * @param file - The file of the policies on Linux.
 */
function removePolicies(values: PolicyValues, file = sleepFile): void {
  try {
    if (process.platform === 'win32') {
      for (const name of Object.keys(values)) {
        execFileSync('reg', ['delete', windowsKey, '/v', name, '/f'], { stdio: 'ignore' });
      }
    } else {
      asAdministrator('rm', ['-f', process.platform === 'darwin' ? macFile : file]);
    }
  } catch {
    // Nothing was set.
  }
}

const certificatesFile = `/etc/${brand.slug}/policies/managed/e2e-certificates.json`;

test('refuses the certificates accepted before, once a policy no longer lets people continue', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const secure = createSecureServer(selfSignedCertificate(), (_request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Secure</title><p>Behind the warning</p>');
  });
  // The server keeps the connections of the browser open, as many do.
  secure.keepAliveTimeout = 120_000;
  await new Promise<void>((done) => secure.listen(0, '127.0.0.1', done));
  const { port } = secure.address() as AddressInfo;
  const url = `https://127.0.0.1:${port}/`;
  // The bookmarks bar tells when the browser applied the policies.
  const values = { SSLErrorOverrideAllowed: false, BookmarkBarEnabled: true };
  const browser = await launch();
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill(url);
    await address.press('Enter');
    const problem = browser.shell.getByRole('region', { name: "Your connection isn't private" });
    await expect(problem).toBeVisible({ timeout: 30_000 });
    await problem.getByText('Details').click();
    await problem.getByRole('button', { name: `Continue to 127.0.0.1:${port}` }).click();
    const page = await waitForPage(browser, (current) => current === url);
    await expect(page.getByText('Behind the warning')).toBeVisible();
    setPolicies(values, certificatesFile);
    await browser.main.evaluate(({ BaseWindow }) => {
      BaseWindow.getAllWindows()[0]?.emit('focus');
    });
    await expect.poll(async () => (await shellState(browser.shell)).bookmarksBar).not.toBe(null);
    // The next page of the site does not come over the connection that is still open.
    await address.fill(`${url}again.html`);
    await address.press('Enter');
    await expect(problem).toBeVisible({ timeout: 30_000 });
    await expect(problem).toContainText('Your organization does not allow continuing');
  } finally {
    removePolicies(values, certificatesFile);
    await browser.close();
    secure.closeAllConnections();
    await new Promise<void>((done) => secure.close(() => done()));
  }
});

test('shows sleeping tabs as managed when a policy sets them', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const policies = { SleepingTabsEnabled: false, SleepingTabsTimeout: 300 };
  setPolicies(policies);
  const browser = await launch();
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill('app://settings/#tabs.sleep');
    await address.press('Enter');
    const page = await waitForPage(browser, (url) => url.startsWith('app://settings'));
    const sleep = page.getByRole('switch', { name: /Put inactive tabs to sleep/ });
    await expect(sleep).not.toBeChecked();
    await expect(sleep).toBeDisabled();
    const after = page.getByRole('combobox', { name: 'Put tabs to sleep after' });
    await expect(after).toHaveValue('300');
    await expect(after.locator('option:checked')).toHaveText('5 minutes');
    await expect(after).toBeDisabled();
    await expect(page.getByText('Managed by your organization')).toHaveCount(2);
  } finally {
    removePolicies(policies);
    await browser.close();
  }
});

test('offers only the layouts that a policy leaves, and keeps its setting when another applies', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const policies = { TabStripPosition: 'left' };
  setPolicies(policies);
  const browser = await launch();
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill('app://settings/#layout');
    await address.press('Enter');
    const page = await waitForPage(browser, (url) => url.startsWith('app://settings'));
    const cards = page.getByRole('radiogroup', { name: 'Layout' });
    // The tabs at the left leave Vertical, which the settings have; the other cards would move
    // the tabs and say who decides.
    await expect(cards.getByRole('radio', { name: 'Vertical' })).toBeChecked();
    await expect(cards.getByRole('radio', { name: 'Vertical' })).toBeEnabled();
    for (const name of ['Classic', 'Compact', 'Zen']) {
      await expect(cards.getByRole('radio', { name })).toBeDisabled();
    }
    await expect(cards.getByText('Managed by your organization')).toHaveCount(3);
    // A request for another preset sets the rest of it and leaves the tabs where they are.
    const result = await page.evaluate(() =>
      window.bridge.invoke('settings.applyLayoutPreset', { preset: 'compact' }),
    );
    expect(result).toEqual({
      applied: ['toolbar.placement', 'toolbar.autoHide', 'appearance.density'],
      locked: ['tabs.position'],
    });
    await expect(
      page.getByRole('status').filter({ hasText: 'Your own arrangement' }),
    ).toBeVisible();
    await expect(browser.shell.getByRole('tablist')).toHaveAttribute(
      'aria-orientation',
      'vertical',
    );
  } finally {
    removePolicies(policies);
    await browser.close();
  }
});

test('leaves out the command that turns hiding the toolbar on or off while a policy sets it', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const policies = { AutoHideToolbar: false };
  const browser = await launch([], {
    settings: {
      'toolbar.placement': 'tab-row',
      'keys.shortcuts': { 'toolbar.toggleAutoHide': ['F8'] },
    },
  });
  try {
    const hiding = async (): Promise<boolean> =>
      (await shellState(browser.shell)).layout.hiding !== null;
    /** The commands of the palette that turn hiding the toolbar on or off. */
    const offered = async (): Promise<number> => {
      await pressNative(browser, 'K', ['primary'], 'app://shell');
      const overlay = await overlayPage(browser);
      const dialog = overlay.getByRole('dialog', { name: 'Command palette' });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('combobox').fill('hiding the toolbar');
      await expect(dialog.getByRole('option').first()).toBeAttached();
      const count = await dialog
        .getByRole('option', { name: /^Turn hiding the toolbar on or off/ })
        .count();
      await pressNative(browser, 'Escape', [], 'app://overlay');
      await expect(dialog).toBeHidden();
      return count;
    };
    // Without the policy, the palette offers the command, and its key turns the hiding on.
    expect(await offered()).toBe(1);
    await pressNative(browser, 'F8', [], 'app://shell');
    await expect.poll(hiding).toBe(true);
    await pressNative(browser, 'F8', [], 'app://shell');
    await expect.poll(hiding).toBe(false);
    // The policy that sets the setting takes the command away, and its key changes nothing.
    setPolicies(policies);
    await browser.main.evaluate(({ BaseWindow }) => {
      BaseWindow.getAllWindows()[0]?.emit('focus');
    });
    await expect.poll(offered).toBe(0);
    await pressNative(browser, 'F8', [], 'app://shell');
    await new Promise((done) => setTimeout(done, 1000));
    expect(await hiding()).toBe(false);
  } finally {
    removePolicies(policies);
    await browser.close();
  }
});

test('saves into the folder that a policy sets without asking, also where the setting asks', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const server = new FixtureServer();
  await server.start();
  const folder = mkdtempSync(join(tmpdir(), 'managed-downloads-'));
  const file = `/etc/${brand.slug}/policies/managed/e2e-downloads.json`;
  // As Chrome does, a folder that an organization sets holds every download, also what
  // people save as and where the setting asks for each file.
  const policies = { DownloadDirectory: folder };
  setPolicies(policies, file);
  const browser = await launch([], { settings: { 'downloads.ask': true } });
  try {
    await recordMenus(browser);
    await browser.main.evaluate(({ dialog }) => {
      dialog.showSaveDialog = () => {
        Object.assign(globalThis, { askedWhere: true });
        return Promise.resolve({ canceled: true, filePath: '' });
      };
    });
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill(`${server.origin}/media.html`);
    await address.press('Enter');
    const page = await waitForPage(browser, (url) => url.endsWith('/media.html'));
    await page.waitForFunction(
      () => (document.getElementById('image') as HTMLImageElement).naturalWidth > 0,
    );
    await page.click('#image', { button: 'right' });
    await chooseMenuItem(browser, [
      process.platform === 'darwin' ? 'Save Image As…' : 'Sa&ve image as…',
    ]);
    const saved = join(folder, 'image.png');
    await expect.poll(() => existsSync(saved), { timeout: 10_000 }).toBe(true);
    const fixture = resolve(import.meta.dirname, 'fixtures', 'image.png');
    await expect.poll(() => readFileSync(saved).equals(readFileSync(fixture))).toBe(true);
    expect(
      await browser.main.evaluate(() => (globalThis as { askedWhere?: boolean }).askedWhere),
    ).toBeUndefined();
    // The settings show the question off, as the organization's.
    const settings = await openSetting(browser, 'downloads.ask');
    const ask = settings.getByRole('switch', { name: 'Ask where to save each file' });
    await expect(ask).not.toBeChecked();
    await expect(ask).toBeDisabled();
    await expect(settings.locator('.row').filter({ has: ask })).toContainText(
      'Managed by your organization',
    );
  } finally {
    removePolicies(policies, file);
    await browser.close();
    await server.stop();
    rmSync(folder, { recursive: true, force: true });
  }
});

/** A policy value as a test sets it, also a wrong one. */
type PolicyValue = string | number | boolean | readonly string[];

/** Mandatory and recommended values that a test sets as an administrator. */
interface LeveledValues {
  readonly mandatory: Readonly<Record<string, PolicyValue>>;
  readonly recommended: Readonly<Record<string, PolicyValue>>;
}

const linuxPolicyFolders = {
  mandatory: `/etc/${brand.slug}/policies/managed`,
  recommended: `/etc/${brand.slug}/policies/recommended`,
} as const;
const linuxIgnoredFile = 'e2e-ignored.json';

/** Text in a property list, with the characters that XML reserves written as entities. */
function plistText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** The value of a property list. */
function plistValue(value: PolicyValue): string {
  if (typeof value === 'boolean') return `<${String(value)}/>`;
  if (typeof value === 'number') return `<integer>${String(value)}</integer>`;
  if (typeof value === 'string') return `<string>${plistText(value)}</string>`;
  return `<array>${value.map((item) => `<string>${plistText(item)}</string>`).join('')}</array>`;
}

/**
 * Sets policies of the system with the types they have, also wrong ones: in the registry of the
 * user, in the managed preferences, which hold only mandatory values, or in a file of each folder.
 * @param values - The values to set.
 * @param created - Receives the folders that it creates, which the removal takes away again.
 */
function setTypedPolicies(values: LeveledValues, created: string[]): void {
  if (process.platform === 'win32') {
    for (const level of ['mandatory', 'recommended'] as const) {
      const key = level === 'mandatory' ? windowsKey : `${windowsKey}\\Recommended`;
      for (const [name, value] of Object.entries(values[level])) {
        // A list is a subkey named after the policy, with the values 1, 2, ... in order.
        if (Array.isArray(value)) {
          execFileSync('reg', ['add', `${key}\\${name}`, '/f']);
          for (const [index, item] of value.entries()) {
            execFileSync('reg', [
              'add',
              `${key}\\${name}`,
              '/v',
              String(index + 1),
              '/t',
              'REG_SZ',
              '/d',
              String(item),
              '/f',
            ]);
          }
          continue;
        }
        const typed =
          typeof value === 'string'
            ? ['REG_SZ', value]
            : ['REG_DWORD', String(typeof value === 'boolean' ? Number(value) : value)];
        execFileSync('reg', [
          'add',
          key,
          '/v',
          name,
          '/t',
          typed[0] ?? '',
          '/d',
          typed[1] ?? '',
          '/f',
        ]);
      }
    }
    return;
  }
  if (process.platform === 'darwin') {
    const entries = Object.entries(values.mandatory)
      .map(([name, value]) => `<key>${name}</key>${plistValue(value)}`)
      .join('');
    asAdministrator('mkdir', ['-p', '/Library/Managed Preferences']);
    asAdministrator(
      'tee',
      [macFile],
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
        `<plist version="1.0"><dict>${entries}</dict></plist>\n`,
    );
    asAdministrator('chmod', ['644', macFile]);
    return;
  }
  for (const level of ['mandatory', 'recommended'] as const) {
    const folder = linuxPolicyFolders[level];
    if (!existsSync(folder)) created.push(folder);
    asAdministrator('mkdir', ['-p', folder]);
    asAdministrator('tee', [`${folder}/${linuxIgnoredFile}`], `${JSON.stringify(values[level])}\n`);
  }
}

/** Removes what {@link setTypedPolicies} set, and the folders that it created. */
function removeTypedPolicies(values: LeveledValues, created: readonly string[]): void {
  try {
    if (process.platform === 'win32') {
      for (const level of ['mandatory', 'recommended'] as const) {
        const key = level === 'mandatory' ? windowsKey : `${windowsKey}\\Recommended`;
        for (const [name, value] of Object.entries(values[level])) {
          // A value that is not set makes reg fail; the others must still go.
          try {
            execFileSync(
              'reg',
              Array.isArray(value)
                ? ['delete', `${key}\\${name}`, '/f']
                : ['delete', key, '/v', name, '/f'],
              { stdio: 'ignore' },
            );
          } catch {
            // This value was not set.
          }
        }
      }
    } else if (process.platform === 'darwin') {
      asAdministrator('rm', ['-f', macFile]);
    } else {
      for (const folder of Object.values(linuxPolicyFolders)) {
        asAdministrator('rm', ['-f', `${folder}/${linuxIgnoredFile}`]);
      }
      for (const folder of created.toReversed()) asAdministrator('rmdir', [folder]);
    }
  } catch {
    // Nothing was set.
  }
}

/** A record of the browser's log, as JSON Lines hold them. */
interface LogRecord {
  readonly level: string;
  readonly message: string;
  readonly fields?: Readonly<Record<string, unknown>>;
}

/** The records of the browser's log. */
function logRecords(profile: string): LogRecord[] {
  return readFileSync(join(profile, 'data', 'logs', 'main.log'), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as LogRecord);
}

/** The policy values that the log reports as ignored, by name, with their fields. */
function ignoredRecords(profile: string): Readonly<Record<string, unknown>>[] {
  return logRecords(profile)
    .filter((record) => record.message === 'Policy value ignored')
    .map((record) => record.fields ?? {});
}

/** The records of the reads of the policies, with the numbers of what did not apply. */
function readRecords(profile: string): Readonly<Record<string, unknown>>[] {
  return logRecords(profile)
    .filter((record) => record.message === 'Policies read')
    .map((record) => record.fields ?? {});
}

/** Opens a setting on the settings page from the address bar of the only tab. */
async function openSetting(browser: Browser, key: string): Promise<Page> {
  await expect(browser.shell.getByRole('tab')).toHaveCount(1);
  const address = browser.shell.getByRole('textbox', {
    name: /^(Address and search bar|Adress- und Suchleiste)$/,
  });
  await address.fill(`app://settings/#${key}`);
  await address.press('Enter');
  return waitForPage(browser, (url) => url.startsWith('app://settings'));
}

test('logs every policy value that does not apply once and says so on the settings page', async () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const policies: LeveledValues = {
    mandatory: {
      ShowHomeButton: 'yes',
      RestoreOnStartup: 2,
      // A policy of Chrome that this browser does not have.
      NewTabPageLocation: 'https://intranet.example/',
      // The mode applies and locks the row of secure DNS; the services, with a brace that
      // does not close, do not.
      DnsOverHttpsMode: 'secure',
      DnsOverHttpsTemplates: 'https://dns.example/dns-query{?dns',
    },
    recommended: { UpdatePolicy: 0 },
  };
  // What the administrator sets once the problems are fixed.
  const fixed: LeveledValues = {
    mandatory: { ShowHomeButton: true, BookmarkBarEnabled: true },
    recommended: {},
  };
  const every: LeveledValues = {
    mandatory: { ...policies.mandatory, ...fixed.mandatory },
    recommended: policies.recommended,
  };
  // The registry of the user may not set the sensitive policies of secure DNS.
  const user = process.platform === 'win32';
  const created: string[] = [];
  try {
    setTypedPolicies(policies, created);
    const browser = await launch();
    try {
      // The managed preferences of macOS hold only mandatory values.
      const expected = [
        ...(user
          ? [{ name: 'DnsOverHttpsMode', level: 'mandatory', state: 'sensitive-requires-machine' }]
          : []),
        {
          name: 'DnsOverHttpsTemplates',
          level: 'mandatory',
          state: user ? 'sensitive-requires-machine' : 'invalid',
        },
        { name: 'NewTabPageLocation', level: 'mandatory', state: 'unknown' },
        { name: 'RestoreOnStartup', level: 'mandatory', state: 'invalid' },
        { name: 'ShowHomeButton', level: 'mandatory', state: 'invalid' },
        ...(process.platform === 'darwin'
          ? []
          : [{ name: 'UpdatePolicy', level: 'recommended', state: 'not-allowed-as-recommended' }]),
      ];
      const reported = (): Record<string, unknown>[] =>
        ignoredRecords(browser.profile)
          .map(({ name, level, state }) => ({ name, level, state }))
          .toSorted((a, b) => String(a.name).localeCompare(String(b.name)));
      // The log of what does not apply loads apart from the policies, so it may come late.
      await expect.poll(reported).toEqual(expected);
      expect(readRecords(browser.profile)).toEqual([{ ignored: expected.length, unreadable: 0 }]);
      for (const record of ignoredRecords(browser.profile)) {
        expect(record['source']).toEqual(expect.any(String));
        expect(record['scope']).toEqual(user ? 'user' : 'machine');
        expect(record['message']).toEqual(expect.any(String));
      }
      if (process.platform === 'linux') {
        expect(
          ignoredRecords(browser.profile).find((record) => record['name'] === 'ShowHomeButton'),
        ).toMatchObject({
          source: `${linuxPolicyFolders.mandatory}/${linuxIgnoredFile}`,
          scope: 'machine',
          message: 'Invalid type: Expected boolean but received "yes"',
        });
      }

      // Another read finds the same values that do not apply and logs nothing again; a valid
      // value that came with it shows that the read happened.
      setTypedPolicies(
        { ...policies, mandatory: { ...policies.mandatory, BookmarkBarEnabled: true } },
        created,
      );
      expect((await shellState(browser.shell)).bookmarksBar).toBe(null);
      const focus = (): Promise<void> =>
        browser.main.evaluate(({ BaseWindow }) => {
          BaseWindow.getAllWindows()[0]?.emit('focus');
        });
      await focus();
      await expect.poll(async () => (await shellState(browser.shell)).bookmarksBar).not.toBe(null);
      expect(reported()).toEqual(expected);
      expect(readRecords(browser.profile)).toHaveLength(1);

      const page = await openSetting(browser, 'home.button');
      const toggle = page.getByRole('switch', { name: /Show home button/ });
      await expect(toggle).not.toBeChecked();
      await expect(toggle).toBeEnabled();
      const homeNote = page.getByText(
        "Your organization's value for the policy ShowHomeButton is not valid and is ignored.",
      );
      await expect(homeNote).toBeVisible();
      // The reason in English is for the log; the page words it in its language.
      await expect(page.getByText('Invalid type')).toHaveCount(0);

      // The row of secure DNS shows the notes of both of its settings.
      const dns = page.getByRole('combobox', { name: 'Use secure DNS' });
      await dns.scrollIntoViewIfNeeded();
      const dnsRow = page.locator('.row').filter({ has: dns });
      if (user) {
        for (const policy of ['DnsOverHttpsMode', 'DnsOverHttpsTemplates']) {
          await expect(
            dnsRow.getByText(
              `Your organization's value for the policy ${policy} is ignored: only a mandatory policy for the whole computer may set it.`,
            ),
          ).toBeVisible();
        }
      } else {
        await expect(dns).toBeDisabled();
        await expect(dnsRow.getByText('Managed by your organization')).toBeVisible();
        await expect(
          dnsRow.getByText(
            "Your organization's value for the policy DnsOverHttpsTemplates is not valid and is ignored.",
          ),
        ).toBeVisible();
      }

      // Once the administrator fixed the values, the next read says that none are left, and
      // the notes go away.
      // The folders stay; the last removal takes them away if the test created them.
      removeTypedPolicies(every, []);
      setTypedPolicies(fixed, created);
      await focus();
      await expect
        .poll(() => readRecords(browser.profile).at(-1))
        .toEqual({ ignored: 0, unreadable: 0 });
      expect(readRecords(browser.profile)).toHaveLength(2);
      expect(reported()).toEqual(expected);
      await expect(toggle).toBeChecked();
      await expect(homeNote).toBeHidden();
      await expect(dnsRow.getByText(/Your organization's value/)).toHaveCount(0);
    } finally {
      await browser.close();
    }
  } finally {
    removeTypedPolicies(every, created);
  }
});

test('words the note of an ignored policy value in the language of the browser', async () => {
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const policies: LeveledValues = { mandatory: { ShowHomeButton: 'yes' }, recommended: {} };
  const created: string[] = [];
  try {
    setTypedPolicies(policies, created);
    const browser = await launch([], { settings: { 'i18n.language': 'de' } });
    try {
      const page = await openSetting(browser, 'home.button');
      await expect(page.getByRole('switch', { name: /Startseiten-Schaltfläche/ })).toBeEnabled();
      await expect(
        page.getByText(
          'Der Wert deiner Organisation für die Richtlinie ShowHomeButton ist ungültig und wird ignoriert.',
        ),
      ).toBeVisible();
      await expect(page.getByText(/Invalid type|Your organization/)).toHaveCount(0);
    } finally {
      await browser.close();
    }
  } finally {
    removeTypedPolicies(policies, created);
  }
});

test("takes Chrome's formats of the search address, the home page and the download folder", async () => {
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  // The registry of the user may not set the sensitive search address.
  test.skip(process.platform === 'win32', 'Needs a machine-wide source for the search address');
  const server = createServer((request, response) => {
    if (request.url === '/report.txt') {
      response.writeHead(200, {
        'content-type': 'text/plain',
        'content-disposition': 'attachment; filename="report.txt"',
      });
      response.end('Fixture report\n');
    } else {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<!doctype html><title>Fixture</title><a href="/report.txt">Report</a>');
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const policies: LeveledValues = {
    mandatory: {
      DefaultSearchProviderSearchURL: 'https://search.example/?q={searchTerms}&ie=utf-8',
      HomepageLocation: 'example.com',
      ShowHomeButton: true,
      DownloadDirectory: join(tmpdir(), 'e2e-${user_name}', 'dl'),
    },
    recommended: {},
  };
  const folder = join(tmpdir(), `e2e-${userInfo().username}`);
  const literal = join(tmpdir(), 'e2e-${user_name}');
  const created: string[] = [];
  try {
    setTypedPolicies(policies, created);
    const browser = await launch();
    try {
      // The searches and the home page would leave the computer; they are noted and cancelled.
      await browser.main.evaluate(({ session }) => {
        const asked: string[] = [];
        Reflect.set(globalThis, 'asked', asked);
        session
          .fromPartition('persist:default')
          .webRequest.onBeforeRequest(
            { urls: ['https://search.example/*', 'https://example.com/*'] },
            (details, callback) => {
              asked.push(details.url);
              callback({ cancel: true });
            },
          );
      });
      const asked = (): Promise<string[]> =>
        browser.main.evaluate(() => Reflect.get(globalThis, 'asked') as string[]);
      await expect(browser.shell.getByRole('tab')).toHaveCount(1);
      const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
      await address.fill('astela policy');
      await address.press('Enter');
      await expect.poll(asked).toEqual(['https://search.example/?q=astela%20policy&ie=utf-8']);
      await browser.shell.getByRole('button', { name: 'Home', exact: true }).click();
      await expect.poll(asked).toContain('https://example.com/');

      await address.fill(`${origin}/`);
      await address.press('Enter');
      const page = await waitForPage(browser, (url) => url === `${origin}/`);
      await page.getByRole('link', { name: 'Report' }).click();
      await expect.poll(() => existsSync(join(folder, 'dl', 'report.txt'))).toBe(true);
      expect(existsSync(literal)).toBe(false);

      await address.fill('app://settings/#search.urlTemplate');
      await address.press('Enter');
      const settings = await waitForPage(browser, (url) => url.startsWith('app://settings'));
      await expect(settings.getByRole('combobox', { name: 'Search engine' })).toBeDisabled();
      const home = settings.getByRole('textbox', { name: 'Home page' });
      await expect(home).toHaveValue('https://example.com');
      await expect(home).toBeDisabled();
      // The folder shows as downloads use it.
      await expect(
        settings
          .locator('.row')
          .filter({ hasText: 'Save downloads in' })
          .getByText(join(folder, 'dl'), { exact: true }),
      ).toBeVisible();
      for (const label of ['Search engine', 'Home page', 'Save downloads in']) {
        await expect(
          settings
            .locator('.row')
            .filter({ hasText: label })
            .getByText('Managed by your organization'),
        ).toBeVisible();
      }
    } finally {
      await browser.close();
    }
  } finally {
    removeTypedPolicies(policies, created);
    rmSync(folder, { recursive: true, force: true });
    rmSync(literal, { recursive: true, force: true });
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

test('locks the sites without blocking by policy, in the shield, the settings and an import', async () => {
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const server = new FixtureServer();
  await server.start();
  const policies: LeveledValues = {
    mandatory: { ContentBlockerEnabled: true, ContentBlockerAllowedSites: ['intranet.example'] },
    recommended: {},
  };
  const folder = mkdtempSync(join(tmpdir(), 'settings-file-'));
  const created: string[] = [];
  try {
    setTypedPolicies(policies, created);
    const browser = await launch();
    try {
      await expect(browser.shell.getByRole('tab')).toHaveCount(1);
      const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
      await address.fill(`${server.origin}/blocker.html`);
      await address.press('Enter');
      await waitForPage(browser, (url) => url.endsWith('/blocker.html'));
      await browser.shell.getByRole('button', { name: 'Content blocker: 2 blocked' }).click();
      const overlay = await overlayPage(browser);
      const popover = overlay.getByRole('dialog', { name: 'Content blocker' });
      const blockHere = popover.getByRole('switch', { name: 'Block ads on 127.0.0.1' });
      await expect(blockHere).toBeChecked();
      await expect(blockHere).toBeDisabled();
      await expect(popover.getByText('Managed by your organization')).toBeVisible();
      await overlay.keyboard.press('Escape');
      await expect.poll(() => overlayAttached(browser)).toBe(false);
      // Site information has the same switch, which the policy locks as well.
      await browser.shell
        .getByRole('button', { name: 'Page on this computer', exact: true })
        .click();
      const siteInfo = (await overlayPage(browser)).getByRole('dialog', {
        name: 'Site information',
      });
      const siteSwitch = siteInfo.getByRole('switch', { name: 'Block ads on 127.0.0.1' });
      await expect(siteSwitch).toBeChecked();
      await expect(siteSwitch).toBeDisabled();
      await expect(siteInfo.getByText('Managed by your organization')).toBeVisible();
      await siteInfo.press('Escape');
      await expect.poll(() => overlayAttached(browser)).toBe(false);

      await address.fill('app://settings/#contentBlocker.allowedSites');
      await address.press('Enter');
      const page = await waitForPage(browser, (url) => url.startsWith('app://settings'));
      const row = page.locator('.row').filter({ has: page.locator('#allowed-sites') });
      await expect(row.getByText('Managed by your organization')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Remove intranet.example' })).toBeDisabled();
      await expect(page.getByRole('textbox', { name: 'Site to add' })).toBeDisabled();
      await expect(row.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
      // An import may not turn the blocker off for every site of a top-level domain.
      const file = join(folder, 'settings.json');
      writeFileSync(
        file,
        JSON.stringify({
          $schemaVersion: 1,
          system: process.platform === 'darwin' ? 'macos' : 'pc',
          settings: { 'contentBlocker.allowedSites': ['com'], 'tabs.position': 'left' },
        }),
      );
      await browser.main.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
      }, file);
      await page.getByRole('button', { name: 'Import settings…' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Imported settings' })).toHaveText(
        'Imported settings: 1. Skipped, as your organization manages them or they are not valid here: 1',
      );
      await expect(page.getByRole('list', { name: 'Sites without blocking' })).toHaveText(
        /^\s*intranet\.example\s*Remove\s*$/,
      );
    } finally {
      await browser.close();
    }
  } finally {
    removeTypedPolicies(policies, created);
    rmSync(folder, { recursive: true, force: true });
    await server.stop();
  }
});

test('shows the managed download folder and leaves the keys of what a policy turns off to the page', async () => {
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const server = new FixtureServer();
  await server.start();
  const folder = join(tmpdir(), 'e2e-dl');
  const policies: LeveledValues = {
    mandatory: {
      DownloadDirectory: folder,
      PrivateModeAvailability: 1,
      DeveloperToolsAvailability: 2,
    },
    recommended: {},
  };
  const created: string[] = [];
  try {
    setTypedPolicies(policies, created);
    const browser = await launch();
    try {
      const settings = await openSetting(browser, 'downloads.folder');
      const row = settings.locator('.row').filter({ hasText: 'Save downloads in' });
      // The folder that applies shows, with the lock of the organization.
      await expect(row.getByText(folder, { exact: true })).toBeVisible();
      await expect(row.getByText('Managed by your organization')).toBeVisible();
      await expect(row.locator('svg.lock')).toBeVisible();
      for (const command of ['window.newPrivate', 'devtools.toggle']) {
        await expect(settings.locator(`[data-command="${command}"]`)).toContainText('No shortcut');
      }

      const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
      await address.fill(`${server.origin}/index.html`);
      await address.press('Enter');
      const page = await waitForPage(browser, (url) => url === `${server.origin}/index.html`);
      await page.evaluate(() => {
        const codes: string[] = [];
        Reflect.set(globalThis, 'codes', codes);
        addEventListener('keydown', (event) => codes.push(event.code));
      });
      const mac = process.platform === 'darwin';
      // F12 elsewhere, Command+Option+I on macOS, and the keys of a new private window.
      await pressNative(browser, mac ? 'I' : 'F12', mac ? ['primary', 'alt'] : [], server.origin);
      await pressNative(browser, 'N', ['primary', 'shift'], server.origin);
      await expect
        .poll(() => page.evaluate(() => Reflect.get(globalThis, 'codes') as string[]))
        .toEqual([mac ? 'KeyI' : 'F12', 'KeyN']);
      expect(
        await browser.main.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length),
      ).toBe(1);
    } finally {
      await browser.close();
    }
  } finally {
    removeTypedPolicies(policies, created);
    await server.stop();
  }
});

test('leaves the keys of private windows and the developer tools to the page once a policy turns them off', async () => {
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const server = new FixtureServer();
  await server.start();
  const policies: LeveledValues = {
    mandatory: { PrivateModeAvailability: 1, DeveloperToolsAvailability: 2 },
    recommended: {},
  };
  const created: string[] = [];
  try {
    const browser = await launch();
    try {
      const settings = await openSetting(browser, 'commandPalette.enabled');
      const rows = ['window.newPrivate', 'devtools.toggle'].map((command) =>
        settings.locator(`[data-command="${command}"]`),
      );
      for (const row of rows) await expect(row).not.toContainText('No shortcut');
      // An administrator turns both off while the browser runs; it reads the policies again
      // when one of its windows gets the focus, and the open settings page follows.
      setTypedPolicies(policies, created);
      await browser.main.evaluate(({ BaseWindow }) => {
        BaseWindow.getAllWindows()[0]?.emit('focus');
      });
      for (const row of rows) await expect(row).toContainText('No shortcut');

      const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
      await address.fill(`${server.origin}/index.html`);
      await address.press('Enter');
      const page = await waitForPage(browser, (url) => url === `${server.origin}/index.html`);
      await page.evaluate(() => {
        const codes: string[] = [];
        Reflect.set(globalThis, 'codes', codes);
        addEventListener('keydown', (event) => codes.push(event.code));
      });
      const mac = process.platform === 'darwin';
      await pressNative(browser, mac ? 'I' : 'F12', mac ? ['primary', 'alt'] : [], server.origin);
      await pressNative(browser, 'N', ['primary', 'shift'], server.origin);
      await expect
        .poll(() => page.evaluate(() => Reflect.get(globalThis, 'codes') as string[]))
        .toEqual([mac ? 'KeyI' : 'F12', 'KeyN']);
      expect(
        await browser.main.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length),
      ).toBe(1);
    } finally {
      await browser.close();
    }
  } finally {
    removeTypedPolicies(policies, created);
    await server.stop();
  }
});

test('keeps an open private window from opening others and closes the developer tools once a policy turns them off', async () => {
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  const server = new FixtureServer();
  await server.start();
  const policies: LeveledValues = {
    mandatory: { PrivateModeAvailability: 1, DeveloperToolsAvailability: 2 },
    recommended: {},
  };
  const created: string[] = [];
  try {
    const browser = await launch();
    try {
      await recordMenus(browser);
      await pressNative(browser, 'N', ['primary', 'shift']);
      const shell = await privateShell(browser);
      const url = `${server.origin}/opener.html`;
      const address = shell.getByRole('textbox', { name: 'Address and search bar' });
      await address.fill(url);
      await address.press('Enter');
      const page = await waitForPage(browser, (shown) => shown === url);
      const toolsOpen = (): Promise<boolean> =>
        browser.main.evaluate(
          ({ webContents }, shown) =>
            webContents
              .getAllWebContents()
              .some((contents) => contents.getURL() === shown && contents.isDevToolsOpened()),
          url,
        );
      await browser.main.evaluate(({ webContents }, shown) => {
        const contents = webContents.getAllWebContents().find((each) => each.getURL() === shown);
        contents?.openDevTools({ mode: 'detach' });
      }, url);
      await expect.poll(toolsOpen).toBe(true);
      // A context menu that opened before offers Inspect.
      await page.click('#link', { button: 'right' });
      // An administrator turns private windows and the developer tools off while the browser
      // runs; it reads the policies again when one of its windows gets the focus.
      setTypedPolicies(policies, created);
      await browser.main.evaluate(({ BaseWindow }) => {
        BaseWindow.getAllWindows()[0]?.emit('focus');
      });
      await expect.poll(toolsOpen).toBe(false);
      await chooseMenuItem(browser, ['Inspect']);
      await new Promise((done) => setTimeout(done, 500));
      expect(await toolsOpen()).toBe(false);
      // What the private page opens goes into tabs of its window: a popup and a link that
      // Shift opens in a new window.
      const windows = (): Promise<number> =>
        browser.main.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length);
      expect(await windows()).toBe(2);
      const tabs = async (): Promise<number> => (await shellState(shell)).tabs.length;
      await page.click('#popup');
      await expect.poll(tabs).toBe(2);
      await shell.getByRole('tab', { name: /Fixture opener/u }).click();
      await page.click('#link', { modifiers: ['Shift'] });
      await expect.poll(tabs).toBe(3);
      expect(await windows()).toBe(2);
    } finally {
      await browser.close();
    }
  } finally {
    removeTypedPolicies(policies, created);
    await server.stop();
  }
});

/** The shell of the private window, once it is open. */
async function privateShell(browser: Browser): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(async () => {
      for (const page of browser.cdp.contexts().flatMap((context) => context.pages())) {
        if (!page.url().startsWith('app://shell')) continue;
        const state = await shellState(page).catch(() => undefined);
        if (state?.private === true) found = page;
      }
      return found !== undefined;
    })
    .toBe(true);
  if (found === undefined) throw new Error('No private window');
  return found;
}

test('writes a warning that --safe-mode has no effect yet', async () => {
  const browser = await launch(['--safe-mode']);
  try {
    const records = logRecords(browser.profile);
    const start = records.find((record) => record.message === 'Starting');
    expect(start?.fields).toBeDefined();
    expect(start?.fields).not.toHaveProperty('safeMode');
    expect(records).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: '--safe-mode is not available in this version and has no effect',
      }),
    );
  } finally {
    await browser.close();
  }
});

test('turns off remote debugging at the start once a policy turns off the developer tools', async () => {
  const packaged = process.env['E2E_APP'];
  test.skip(packaged === undefined, 'Starts the test package itself');
  const profile = mkdtempSync(join(tmpdir(), 'e2e-switches-'));
  const report = join(profile, 'report.json');
  // The policy comes from the cache of the last start, as the sources of this machine have none.
  writeFileSync(
    join(profile, 'policy-cache.json'),
    JSON.stringify([
      {
        name: 'DeveloperToolsAvailability',
        value: 2,
        level: 'mandatory',
        scope: 'machine',
        source: 'e2e',
      },
    ]),
  );
  try {
    const args = [
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      `--smoke-test=${report}`,
    ];
    if (process.platform === 'linux' && process.getuid?.() === 0) args.unshift('--no-sandbox');
    const child = spawn(packaged ?? '', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let output = '';
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    await new Promise((done) => child.once('exit', done));
    expect(existsSync(report)).toBe(true);
    expect(output).not.toContain('DevTools listening on');
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
