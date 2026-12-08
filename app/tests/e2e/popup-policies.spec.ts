import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FixtureServer,
  launch,
  overlayAttached,
  overlayPage,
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

/** The host of the fixture server, as the filters of the policies name it. */
const host = (): string => new URL(server.origin).hostname;

/** The page that opens a window without a click as it loads. */
const popunder = (): string => `${server.origin}/popunder.html?ways=onload`;

async function open(browser: Browser, url: string): Promise<Page> {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill(url);
  await address.press('Enter');
  return waitForPage(browser, (current) => current === url);
}

/** The chip of the pop-up blocker in the address bar. */
function chip(browser: Browser): Locator {
  return browser.shell.getByRole('button', { name: 'Pop-up blocked', exact: true });
}

/** The decisions that the settings keep for the sites. */
function savedSites(browser: Browser): Record<string, Record<string, string>> {
  try {
    const parsed = JSON.parse(readFileSync(join(browser.profile, 'data', 'settings.json'), 'utf8'));
    return (parsed.user?.['permissions.sites'] ?? {}) as Record<string, Record<string, string>>;
  } catch {
    return {};
  }
}

/** The choice for all sites that the settings keep, if people made one. */
function savedDefault(browser: Browser): unknown {
  try {
    const parsed = JSON.parse(readFileSync(join(browser.profile, 'data', 'settings.json'), 'utf8'));
    return parsed.user?.['permissions.popups'];
  } catch {
    return undefined;
  }
}

/** Opens the row of pop-ups on the settings page, and returns the page. */
async function popupSettings(browser: Browser): Promise<Page> {
  const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
  await address.fill('app://settings/#permissions.popups');
  await address.press('Enter');
  return waitForPage(browser, (url) => url.startsWith('app://settings'));
}

/** Opens site information with a click on the chip of the connection, and returns it. */
async function siteInfo(browser: Browser): Promise<Locator> {
  await browser.shell.getByRole('button', { name: 'Page on this computer', exact: true }).click();
  const dialog = (await overlayPage(browser)).getByRole('dialog', { name: 'Site information' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('with policies of the machine', () => {
  // A test may change the policies of the system only on a CI runner, which is thrown away.
  test.skip(process.env['CI'] === undefined, 'Changes the policies of the system');
  test.skip(process.platform !== 'linux', 'Writes the policies of the machine as Linux keeps them');

  test('blocks the pop-ups of a listed site even where pop-ups are allowed, and says who decides', async () => {
    const policies = new MachinePolicies('e2e-popups-blocked');
    try {
      policies.set({ DefaultPopupsSetting: 1, PopupsBlockedForUrls: [host()] });
      const browser = await launch();
      try {
        await open(browser, popunder());
        await expect(chip(browser)).toBeVisible({ timeout: 10_000 });
        await expect(browser.shell.getByRole('tab')).toHaveCount(1);
        await chip(browser).click();
        const popover = (await overlayPage(browser)).getByRole('dialog', {
          name: 'Pop-ups blocked on this page',
        });
        await expect(popover).toContainText(`Your organization decides about pop-ups from`);
        await expect(popover.getByRole('button', { name: /^Always allow pop-ups/ })).toHaveCount(0);
        await popover.press('Escape');
        await expect.poll(() => overlayAttached(browser)).toBe(false);
        // Site information shows the state, and people cannot change it.
        const dialog = await siteInfo(browser);
        const popups = dialog.getByRole('switch', { name: 'Pop-ups' });
        await expect(popups).not.toBeChecked();
        await expect(popups).toBeDisabled();
        await expect(dialog).toContainText('Managed by your organization');
        expect(savedSites(browser)).toEqual({});
      } finally {
        await browser.close();
      }
    } finally {
      policies.remove();
    }
  });

  test('lets a listed site open a pop-up without a click, whatever people decided', async () => {
    const policies = new MachinePolicies('e2e-popups-allowed');
    try {
      policies.set({ PopupsAllowedForUrls: [host()] });
      const browser = await launch([], {
        settings: { 'permissions.sites': { [server.origin]: { popups: 'block' } } },
      });
      try {
        await open(browser, popunder());
        await expect(browser.shell.getByRole('tab')).toHaveCount(2, { timeout: 10_000 });
        await waitForPage(browser, (url) => url === `${server.origin}/opened.html?onload`);
        await expect(chip(browser)).toHaveCount(0);
        await browser.shell.getByRole('tab').first().click();
        const dialog = await siteInfo(browser);
        const popups = dialog.getByRole('switch', { name: 'Pop-ups' });
        await expect(popups).toBeChecked();
        await expect(popups).toBeDisabled();
      } finally {
        await browser.close();
      }
    } finally {
      policies.remove();
    }
  });

  test('lets an exception with a scheme and without a port hold on any port of the site, as Chrome does', async () => {
    const policies = new MachinePolicies('e2e-popups-any-port');
    try {
      // The fixture server is not on port 80, the default port of http, and the pattern that
      // names the scheme decides before the one that names the host alone.
      expect(new URL(server.origin).port).not.toBe('');
      policies.set({ PopupsBlockedForUrls: [host()], PopupsAllowedForUrls: [`http://${host()}`] });
      const browser = await launch();
      try {
        await open(browser, popunder());
        await expect(browser.shell.getByRole('tab')).toHaveCount(2, { timeout: 10_000 });
        await waitForPage(browser, (url) => url === `${server.origin}/opened.html?onload`);
        await expect(chip(browser)).toHaveCount(0);
      } finally {
        await browser.close();
      }
    } finally {
      policies.remove();
    }
  });

  test('lets a mandatory default beat what people chose for a site, which they cannot change', async () => {
    const policies = new MachinePolicies('e2e-popups-mandatory');
    try {
      policies.set({ DefaultPopupsSetting: 2 });
      const browser = await launch([], {
        settings: { 'permissions.sites': { [server.origin]: { popups: 'allow' } } },
      });
      try {
        // The choice that the person made before the policy no longer counts.
        await open(browser, popunder());
        await expect(chip(browser)).toBeVisible({ timeout: 10_000 });
        await expect(browser.shell.getByRole('tab')).toHaveCount(1);
        await chip(browser).click();
        const popover = (await overlayPage(browser)).getByRole('dialog', {
          name: 'Pop-ups blocked on this page',
        });
        await expect(popover).toContainText('Your organization decides about pop-ups from');
        await expect(popover.getByRole('button', { name: /^Always allow pop-ups/ })).toHaveCount(0);
        await popover.press('Escape');
        await expect.poll(() => overlayAttached(browser)).toBe(false);
        const dialog = await siteInfo(browser);
        const popups = dialog.getByRole('switch', { name: 'Pop-ups' });
        await expect(popups).not.toBeChecked();
        await expect(popups).toBeDisabled();
        await dialog.press('Escape');
        await expect.poll(() => overlayAttached(browser)).toBe(false);
        // The settings keep the choice, and people can neither change nor remove it.
        const settings = await popupSettings(browser);
        const row = settings.getByRole('combobox', { name: `Pop-ups for ${server.origin}` });
        await expect(row).toHaveValue('allow');
        await expect(row).toBeDisabled();
        await expect(
          settings.getByRole('button', { name: `Remove Pop-ups for ${server.origin}` }),
        ).toBeDisabled();
        await expect(
          settings
            .locator('[data-row="permissions.popups"]')
            .getByText('Managed by your organization'),
        ).toHaveCount(2);
        await expect(settings.getByRole('button', { name: 'Reset Pop-ups' })).toHaveCount(0);
        expect(savedSites(browser)).toEqual({ [server.origin]: { popups: 'allow' } });
      } finally {
        await browser.close();
      }
    } finally {
      policies.remove();
    }
  });

  test('locks the default for all sites in the settings', async () => {
    const policies = new MachinePolicies('e2e-popups-default');
    try {
      policies.set({ DefaultPopupsSetting: 1 });
      const browser = await launch();
      try {
        await open(browser, popunder());
        await expect(browser.shell.getByRole('tab')).toHaveCount(2, { timeout: 10_000 });
        const settings = await open(browser, 'app://settings/#permissions.popups').catch(() =>
          waitForPage(browser, (url) => url.startsWith('app://settings')),
        );
        const allow = settings.getByRole('radio', { name: 'Allow on all sites' });
        await expect(allow).toBeChecked();
        await expect(allow).toBeDisabled();
        await expect(settings.getByText('Managed by your organization').first()).toBeVisible();
      } finally {
        await browser.close();
      }
    } finally {
      policies.remove();
    }
  });
});

test('lists a site that people allowed from the chip in the settings and removes it again', async () => {
  const browser = await launch();
  try {
    await open(browser, popunder());
    await expect(chip(browser)).toBeVisible({ timeout: 10_000 });
    await chip(browser).click();
    const overlay = await overlayPage(browser);
    const site = new URL(server.origin).host;
    await overlay.getByRole('button', { name: `Always allow pop-ups from ${site}` }).click();
    await expect.poll(() => savedSites(browser)).toEqual({ [server.origin]: { popups: 'allow' } });
    await overlay.keyboard.press('Escape');
    await expect.poll(() => overlayAttached(browser)).toBe(false);

    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill('app://settings/#permissions.popups');
    await address.press('Enter');
    const settings = await waitForPage(browser, (url) => url.startsWith('app://settings'));
    const row = settings.getByRole('combobox', { name: `Pop-ups for ${server.origin}` });
    await expect(row).toHaveValue('allow');
    await expect(settings.getByRole('radio', { name: 'Block without a click' })).toBeChecked();
    await row.selectOption('block');
    await expect.poll(() => savedSites(browser)).toEqual({ [server.origin]: { popups: 'block' } });
    await settings.getByRole('button', { name: `Remove Pop-ups for ${server.origin}` }).click();
    await expect.poll(() => savedSites(browser)).toEqual({});
    await expect(row).toHaveCount(0);
    await expect(
      settings.getByText('You have not allowed or blocked pop-ups for any site.'),
    ).toBeVisible();
  } finally {
    await browser.close();
  }
});

test('lets people allow pop-ups on all sites in the settings, and a site that they blocked stays blocked', async () => {
  const browser = await launch();
  try {
    const address = browser.shell.getByRole('textbox', { name: 'Address and search bar' });
    await address.fill('app://settings/#permissions.popups');
    await address.press('Enter');
    const settings = await waitForPage(browser, (url) => url.startsWith('app://settings'));
    await settings.getByRole('radio', { name: 'Allow on all sites' }).check();
    await expect
      .poll(() => {
        try {
          const file = readFileSync(join(browser.profile, 'data', 'settings.json'), 'utf8');
          return JSON.parse(file).user?.['permissions.popups'];
        } catch {
          return undefined;
        }
      })
      .toBe('allow');
    await open(browser, popunder());
    await waitForPage(browser, (url) => url === `${server.origin}/opened.html?onload`);
    await expect(chip(browser)).toHaveCount(0);
  } finally {
    await browser.close();
  }
});

test('resets the pop-ups in the settings and keeps the answers of the sites', async () => {
  const browser = await launch([], {
    settings: {
      'permissions.popups': 'allow',
      'permissions.sites': {
        'https://meet.example': { camera: 'allow', popups: 'block' },
        'https://news.example': { popups: 'allow' },
      },
    },
  });
  try {
    const settings = await popupSettings(browser);
    await settings.getByRole('button', { name: 'Reset Pop-ups' }).click();
    await expect
      .poll(() => savedSites(browser))
      .toEqual({ 'https://meet.example': { camera: 'allow' } });
    await expect.poll(() => savedDefault(browser)).toBeUndefined();
    await expect(settings.getByRole('radio', { name: 'Block without a click' })).toBeChecked();
    await expect(
      settings.getByText('You have not allowed or blocked pop-ups for any site.'),
    ).toBeVisible();
    await expect(
      settings.getByRole('combobox', { name: 'Camera for https://meet.example' }),
    ).toHaveValue('allow');
    // An answer of a site is no change of the pop-ups.
    await expect(settings.getByRole('button', { name: 'Reset Pop-ups' })).toHaveCount(0);
    await settings.getByRole('button', { name: 'Show changed settings' }).click();
    await expect(settings.getByRole('radiogroup', { name: 'Pop-ups' })).toBeHidden();
    await expect(settings.getByRole('button', { name: 'Reset Site permissions' })).toBeVisible();
  } finally {
    await browser.close();
  }
});

test('resets the answers of the sites in the settings and keeps their pop-ups', async () => {
  const browser = await launch([], {
    settings: {
      'permissions.sites': {
        'https://meet.example': { camera: 'allow', popups: 'block' },
        'https://news.example': { popups: 'allow' },
      },
    },
  });
  try {
    const settings = await popupSettings(browser);
    await settings.getByRole('button', { name: 'Reset Site permissions' }).click();
    await expect
      .poll(() => savedSites(browser))
      .toEqual({
        'https://meet.example': { popups: 'block' },
        'https://news.example': { popups: 'allow' },
      });
    await expect(settings.getByText('No site has asked yet.')).toBeVisible();
    await expect(settings.getByRole('button', { name: 'Reset Site permissions' })).toHaveCount(0);
    await expect(
      settings.getByRole('combobox', { name: 'Pop-ups for https://news.example' }),
    ).toHaveValue('allow');
    await settings.getByRole('button', { name: 'Reset Pop-ups' }).click();
    await expect.poll(() => savedSites(browser)).toEqual({});
  } finally {
    await browser.close();
  }
});

test('offers to reset in site information only what people decided for the site', async () => {
  const browser = await launch([], { settings: { 'permissions.popups': 'allow' } });
  try {
    await open(browser, `${server.origin}/permissions.html`);
    const dialog = await siteInfo(browser);
    const popups = dialog.getByRole('switch', { name: 'Pop-ups' });
    const reset = dialog.getByRole('button', { name: 'Reset permissions' });
    // The row shows the choice for all sites, which is nothing of the site's own.
    await expect(popups).toBeChecked();
    await expect(reset).toHaveCount(0);
    await popups.click();
    await expect(popups).not.toBeChecked();
    await expect.poll(() => savedSites(browser)).toEqual({ [server.origin]: { popups: 'block' } });
    await reset.click();
    // The site follows the choice for all sites again.
    await expect(popups).toBeChecked();
    await expect(reset).toHaveCount(0);
    await expect.poll(() => savedSites(browser)).toEqual({});
  } finally {
    await browser.close();
  }
});

test('changes the pop-ups of a site in site information where they are allowed for all sites', async () => {
  const browser = await launch([], { settings: { 'permissions.popups': 'allow' } });
  try {
    await open(browser, `${server.origin}/permissions.html`);
    const dialog = await siteInfo(browser);
    const popups = dialog.getByRole('switch', { name: 'Pop-ups' });
    await expect(popups).toBeChecked();
    await expect(popups).toBeEnabled();
    await popups.click();
    await expect(popups).not.toBeChecked();
    await expect.poll(() => savedSites(browser)).toEqual({ [server.origin]: { popups: 'block' } });
    await dialog.press('Escape');
    await expect.poll(() => overlayAttached(browser)).toBe(false);
    // The site that people blocked needs a click again, although all sites may open them.
    await open(browser, popunder());
    await expect(chip(browser)).toBeVisible({ timeout: 10_000 });
    await expect(browser.shell.getByRole('tab')).toHaveCount(1);
  } finally {
    await browser.close();
  }
});
