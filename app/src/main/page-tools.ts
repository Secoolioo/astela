import { app, dialog, type WebContents } from 'electron';
import { uiLocale } from './ui-language.ts';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { paperSizeFor } from '../domain/page-tools/paper-size.ts';
import type { Logger } from '../kernel/logging/logger.ts';
import type { BrowserWindowController, PageCommand } from '../platform/electron/browser-window.ts';
import { expandFolder } from './download-folder.ts';
import { translatorFor } from './i18n/i18n.ts';

/** What the tools of a web page need from the browser process. */
export interface PageToolDependencies {
  /** Whether a policy lets people open the developer tools. */
  readonly developerTools: () => boolean;
  readonly logger: Logger;
  /** The folder of downloads, as the settings choose it, where a saved page goes first. */
  readonly downloadFolder: () => string;
}

/**
 * Prints a web page, saves it, also as PDF, shows its source in a new tab, or opens or closes
 * its developer tools. The module loads with the first of these commands.
 * @param window - The window of the page's tab.
 * @param command - The command.
 * @param contents - The page.
 * @param deps - What the tools need.
 */
export async function runPageCommand(
  window: BrowserWindowController,
  command: PageCommand,
  contents: WebContents,
  deps: PageToolDependencies,
): Promise<void> {
  switch (command) {
    case 'page.print':
      contents.print({}, (printed, reason) => {
        if (!printed && reason !== 'Print job canceled') {
          deps.logger.warn('The page was not printed', { reason });
        }
      });
      break;
    case 'page.save': {
      const i18n = translatorFor(uiLocale(), process.platform);
      const name = `${safeFileName(contents.getTitle()) || 'page'}.html`;
      const { canceled, filePath } = await dialog.showSaveDialog(window.window, {
        defaultPath: join(expandFolder(deps.downloadFolder()), name),
        filters: [{ name: i18n.t('dialog.webPage'), extensions: ['html', 'htm'] }],
      });
      if (!canceled && filePath !== undefined && !contents.isDestroyed()) {
        // Saving fails when the page changes meanwhile, such as when it loads again.
        await contents.savePage(filePath, 'HTMLComplete').catch((error: unknown) => {
          deps.logger.warn('The page was not saved', { error: String(error) });
        });
      }
      break;
    }
    case 'page.savePdf': {
      // Electron has no print preview with its Save as PDF; this saves the page as the system
      // prints it, on the paper of the system's region, and the page may choose another.
      const locale = uiLocale();
      const i18n = translatorFor(locale, process.platform);
      const name = `${safeFileName(contents.getTitle()) || 'page'}.pdf`;
      const { canceled, filePath } = await dialog.showSaveDialog(window.window, {
        defaultPath: join(deps.downloadFolder(), name),
        filters: [{ name: i18n.t('dialog.pdf'), extensions: ['pdf'] }],
      });
      if (canceled || filePath === undefined || contents.isDestroyed()) break;
      await contents
        .printToPDF({
          pageSize: paperSizeFor(app.getSystemLocale(), locale),
          preferCSSPageSize: true,
        })
        .then((pdf) => writeFile(filePath, pdf))
        .catch((error: unknown) => {
          deps.logger.warn('The page was not saved as PDF', { error: String(error) });
        });
      break;
    }
    case 'page.source': {
      // As in Chrome, also the source of a local file.
      const url = contents.getURL();
      if (/^(?:https?|file):/i.test(url)) window.tabs.open(`view-source:${url}`);
      break;
    }
    case 'devtools.toggle':
      if (contents.isDevToolsOpened()) {
        // The key that closes them is still being handled; on Windows, closing the window of
        // the tools before that ended the browser.
        setTimeout(() => {
          if (!contents.isDestroyed()) contents.closeDevTools();
        }, 0);
      } else if (deps.developerTools()) contents.openDevTools({ mode: 'detach' });
      break;
  }
}

/** A title as a file name: without characters that file systems refuse, and not too long. */
function safeFileName(title: string): string {
  // Control characters and the characters that Windows forbids in file names.
  return title
    .replace(/[\p{Cc}<>:"/\\|?*]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}
