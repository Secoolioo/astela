import { app, BaseWindow, dialog, shell, type DownloadItem, type Session } from 'electron';
import { existsSync, renameSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import { basename } from 'node:path';
import { progressOf, type DownloadState } from '../domain/downloads/downloads.ts';
import type { Logger } from '../kernel/logging/logger.ts';
import type {
  BrowserWindowController,
  WindowManager,
} from '../platform/electron/browser-window.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import type { IpcRouter } from '../platform/electron/ipc-router.ts';
import type { OverlayOptions } from '../platform/electron/overlay.ts';
import type { OverlayAnchor, PopoverAnchor } from '../shared/ipc/overlay-anchor.ts';
import {
  DownloadAction,
  OpenDownloadsFolder,
  type OverlayContent,
} from '../shared/ipc/overlay-contracts.ts';
import { ShellCommand } from '../shared/ipc/shell-contracts.ts';
import {
  existingOverlay,
  focusBackOf,
  overlayBySender,
  overlayOf,
  rectOf,
  track,
} from './overlays.ts';
import { quarantine } from '../platform/node/quarantine.ts';
import { translatorFor } from './i18n/i18n.ts';
import { uiLocale } from './ui-language.ts';
import { expandFolder } from './download-folder.ts';

/** What the list of downloads needs from the composition root. */
export interface DownloadsDependencies {
  readonly data: DataClient;
  readonly windows: WindowManager;
  /** The session of web pages in regular or private windows, which downloads a file again. */
  readonly webSession: (privateWindow: boolean) => Session;
  readonly overlay: OverlayOptions;
  readonly router: IpcRouter;
  readonly logger: Logger;
  /** The folder where downloads are saved. */
  readonly folder: () => string;
}

/** A download of the list, and the running download of this session, if it has one. */
interface Entry {
  /** Its id in this session, which the panel uses. */
  readonly id: number;
  /** Its id in the profile database, once it is there. */
  dbId: number | undefined;
  readonly url: string;
  readonly path: string;
  /** The file that the download writes while it runs, which is its path unless it asks. */
  readonly file: string;
  total: number;
  received: number;
  state: DownloadState;
  paused: boolean;
  item: DownloadItem | undefined;
  /** Whether a private window downloaded it: such a download is not kept in the profile. */
  readonly privateWindow: boolean;
  /**
   * The session of the page that started it, such as that of a workspace that keeps its cookies
   * apart, which a retry uses; unknown for a download of an earlier run.
   */
  readonly session?: Session | undefined;
}

/** Waits until a file is gone, for at most five seconds. */
async function gone(file: string): Promise<void> {
  for (let waited = 0; existsSync(file) && waited < 5000; waited += 100)
    await new Promise((resolve) => setTimeout(resolve, 100));
}

/** Most downloads that the panel shows. */
const shownDownloads = 50;

/** How often the panel and the downloads button follow the progress, in milliseconds. */
const refreshInterval = 250;

/**
 * The list of downloads: the downloads of this session and those that the profile database
 * keeps from before, a panel at the downloads button, and the button's progress.
 */
export class Downloads {
  private readonly deps: DownloadsDependencies;
  /** Newest first. */
  private readonly entries: Entry[] = [];
  private readonly loaded: Promise<void>;
  /** Downloads on their way into the stored list, until the list has their state. */
  private readonly storing = new Set<Promise<void>>();
  private nextId = 1;
  /** Whether regular windows (`false`) and private windows (`true`) show the button. */
  private readonly shown = new Set<boolean>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The button that each window's panel opened at. */
  private readonly anchors = new WeakMap<BrowserWindowController, OverlayAnchor>();
  /** The private windows that ask whether to cancel the downloads of private windows. */
  private readonly asking = new WeakSet<BrowserWindowController>();
  /** The private windows that close although downloads of private windows run. */
  private readonly leaving = new WeakSet<BrowserWindowController>();

  /** @param deps - The data service, the windows and the overlay. */
  constructor(deps: DownloadsDependencies) {
    this.deps = deps;
    this.loaded = this.load();
    deps.router.handle(DownloadAction, ({ id, action }) => (this.act(id, action), null));
    deps.router.handle(OpenDownloadsFolder, (_request, { sender }) => {
      overlayBySender(sender.id)?.close();
      void shell.openPath(expandFolder(this.deps.folder()));
      return null;
    });
  }

  /**
   * Shows the downloads button from now on, such as for its shortcut.
   * @param privateWindow - Whether the button of private windows shows, or of regular ones.
   */
  reveal(privateWindow: boolean): void {
    this.shown.add(privateWindow);
  }

  /**
   * Shows the downloads button of a window, as for its shortcut, and has the shell open the
   * list at it.
   * @param window - The window.
   */
  openAtButton(window: BrowserWindowController): void {
    this.reveal(window.isPrivate);
    window.refreshShell();
    this.deps.router.publish(ShellCommand, window.shellContents, 'downloads.open');
  }

  /**
   * How the downloads button looks: `null` hides it until the browser downloads something.
   * Regular and private windows each count only their own downloads.
   * @param privateWindow - Whether the button is one of a private window.
   */
  summary(
    privateWindow: boolean,
  ): { readonly active: number; readonly progress: number | null } | null {
    if (!this.shown.has(privateWindow)) return null;
    const active = this.entries.filter(
      (entry) => entry.privateWindow === privateWindow && entry.state === 'progressing',
    );
    const sizes = active.map((entry) => progressOf(entry));
    const known = sizes.every((size) => size !== undefined) && active.length > 0;
    const total = active.reduce((sum, entry) => sum + entry.total, 0);
    const received = active.reduce((sum, entry) => sum + entry.received, 0);
    return { active: active.length, progress: known && total > 0 ? received / total : null };
  }

  /**
   * Asks where to save a download, which goes on under a name of its own meanwhile, and
   * follows it under the chosen name; a cancelled question cancels the download.
   * @param item - Electron's download, saved under its working name.
   * @param privateWindow - Whether a page of a private window started it.
   * @param suggested - Where the question suggests to save it.
   * @param session - The session of the page that started it.
   */
  async ask(
    item: DownloadItem,
    privateWindow: boolean,
    suggested: string,
    session?: Session,
  ): Promise<void> {
    const working = item.getSavePath();
    const window = BaseWindow.getFocusedWindow() ?? undefined;
    const options = { defaultPath: suggested };
    const { canceled, filePath } =
      window === undefined
        ? await dialog.showSaveDialog(options)
        : await dialog.showSaveDialog(window, options);
    if (canceled || filePath === undefined || filePath === '') {
      item.cancel();
      if (item.getState() === 'completed') await rm(working, { force: true });
      return;
    }
    const chosen = filePath;
    // The file moves to its place before the list marks it as finished.
    if (item.getState() === 'completed') this.move(working, chosen);
    else {
      item.once('done', (_event, state) => {
        if (state === 'completed') this.move(working, chosen);
      });
    }
    this.track(item, privateWindow, chosen, session);
  }

  /**
   * Moves a finished download from its working name to the file that was chosen for it: at
   * once by a rename, so the list marks the file where it is, or by a copy to another drive.
   */
  private move(from: string, to: string): void {
    try {
      renameSync(from, to);
    } catch {
      void copyFile(from, to)
        .then(() => rm(from, { force: true }))
        .catch((error: unknown) => {
          this.deps.logger.warn('A download could not be moved', { error: String(error) });
        });
    }
  }

  /**
   * Follows a download that started, whose file was chosen already.
   * @param item - Electron's download.
   * @param privateWindow - Whether a page of a private window started it.
   * @param path - Where the file is, once it finished; the download's own path by default.
   * @param session - The session of the page that started it.
   */
  track(
    item: DownloadItem,
    privateWindow: boolean,
    path = item.getSavePath(),
    session?: Session,
  ): void {
    // A small download can finish while the list loads; it sends no events any more.
    const state = item.getState();
    const entry: Entry = {
      id: this.nextId,
      dbId: undefined,
      url: item.getURL(),
      path,
      file: item.getSavePath(),
      total: item.getTotalBytes(),
      received: item.getReceivedBytes(),
      state,
      paused: state === 'progressing' && item.isPaused(),
      item: state === 'progressing' ? item : undefined,
      privateWindow,
      session,
    };
    this.nextId += 1;
    this.entries.unshift(entry);
    this.shown.add(privateWindow);
    // The download joins the stored list after the list from before has loaded; downloads of
    // private windows are not stored.
    if (!privateWindow) this.store(entry);
    if (state !== 'progressing') {
      if (state === 'completed') this.markFromWeb(entry);
      this.changed();
      return;
    }
    item.on('updated', (_event, update) => {
      entry.received = item.getReceivedBytes();
      entry.total = item.getTotalBytes();
      entry.paused = item.isPaused();
      entry.state = update === 'interrupted' ? 'interrupted' : 'progressing';
      this.changed();
    });
    item.once('done', (_event, done) => {
      entry.received = item.getReceivedBytes();
      entry.total = item.getTotalBytes();
      entry.paused = false;
      entry.state = done;
      entry.item = undefined;
      if (done === 'completed') this.markFromWeb(entry);
      this.save(entry);
      this.changed();
    });
    this.changed();
  }

  /**
   * Cancels the downloads of private windows and leaves them out of the list, after the last
   * private window closed. Their finished files stay.
   */
  forgetPrivate(): void {
    for (const entry of this.entries.filter((candidate) => candidate.privateWindow)) {
      entry.item?.cancel();
      this.entries.splice(this.entries.indexOf(entry), 1);
    }
    this.shown.delete(true);
    this.changed();
  }

  /**
   * Keeps the last private window open while downloads of private windows run, which closing it
   * would cancel, and asks first, as Chrome does: Keep downloading leaves the window open, with
   * a new tab page if its last tab closed, and Cancel downloads closes it.
   * @param window - The private window that is about to close.
   * @returns Whether the window stays open for now.
   */
  holdsPrivateClose(window: BrowserWindowController): boolean {
    const running = this.entries.some((entry) => entry.privateWindow && entry.item !== undefined);
    const last = !this.deps.windows.all.some(
      (other) => other !== window && other.isPrivate && !other.closing,
    );
    if (!running || !last || window.closing || this.leaving.has(window)) return false;
    if (this.asking.has(window)) return true;
    this.asking.add(window);
    if (window.tabs.all.length === 0) window.tabs.open();
    const i18n = translatorFor(uiLocale(), process.platform);
    dialog
      .showMessageBox(window.window, {
        type: 'warning',
        message: i18n.t('dialog.privateDownloads'),
        detail: i18n.t('dialog.privateDownloadsDetail'),
        buttons: [i18n.t('dialog.keepDownloading'), i18n.t('dialog.cancelDownloads')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then(({ response }) => {
        if (response !== 1 || window.window.isDestroyed()) return;
        this.leaving.add(window);
        window.window.close();
      })
      .catch((error: unknown) => {
        this.deps.logger.warn('The question about private downloads failed', {
          error: String(error),
        });
      })
      .finally(() => this.asking.delete(window));
    return true;
  }

  /**
   * Opens the panel of the list at the downloads button of a window.
   * @param window - The window.
   * @param anchor - The button, and whether the keyboard opened the panel.
   */
  open(window: BrowserWindowController, anchor: PopoverAnchor): void {
    this.shown.add(window.isPrivate);
    const rect = rectOf(anchor);
    this.anchors.set(window, rect);
    const overlay = overlayOf(window, this.deps.overlay, this.deps.router);
    overlay.open(this.panel(rect, window.isPrivate), {
      popover: { kind: 'downloads', folder: null },
      focusBack: focusBackOf(window, anchor),
    });
    track(window, overlay);
    this.deps.windows.refreshShells();
    // The list from before fills the panel once it has loaded.
    void this.loaded.then(() => this.changed());
  }

  /**
   * Marks a finished download as coming from the internet on macOS, so Gatekeeper checks it
   * before it opens.
   */
  private markFromWeb(entry: Entry): void {
    if (process.platform !== 'darwin') return;
    void quarantine(entry.path, app.getName(), Date.now()).then((marked) => {
      if (!marked) this.deps.logger.warn('A download could not be marked as coming from the web');
    });
  }

  /**
   * Waits until every download has been sent to the stored list with its state: the browser
   * waits for this before it waits for the data service and quits, so that a download that
   * finished just before is kept as finished.
   */
  async settled(): Promise<void> {
    await this.loaded;
    await Promise.all(this.storing);
  }

  /** Adds a download to the stored list, once the list from before has loaded. */
  private store(entry: Entry): void {
    const stored = this.loaded.then(async () => {
      try {
        entry.dbId = await this.deps.data.call('addDownload', entry.url, entry.path, entry.total);
        if (entry.state !== 'progressing') this.save(entry);
      } catch (error: unknown) {
        this.deps.logger.warn('A download was not added to the list', { error: String(error) });
      }
    });
    this.storing.add(stored);
    void stored.then(() => this.storing.delete(stored));
  }

  private async load(): Promise<void> {
    try {
      // Downloads that ran when the browser stopped did not finish.
      await this.deps.data.call('interruptDownloads');
      const stored = await this.deps.data.call('downloads', shownDownloads);
      for (const row of stored) {
        this.entries.push({
          id: this.nextId,
          dbId: row.id,
          url: row.url,
          path: row.path,
          file: row.path,
          total: row.total,
          received: row.received,
          state: row.state,
          paused: false,
          item: undefined,
          privateWindow: false,
        });
        this.nextId += 1;
      }
    } catch (error: unknown) {
      this.deps.logger.warn('The list of downloads could not be read', { error: String(error) });
    }
  }

  private act(id: number, action: string): void {
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (entry === undefined) return;
    const item = entry.item;
    switch (action) {
      case 'pause':
        item?.pause();
        break;
      case 'resume':
        if (item?.canResume() === true) item.resume();
        break;
      case 'cancel':
        item?.cancel();
        break;
      case 'open':
        if (entry.state === 'completed' && existsSync(entry.path)) {
          void shell.openPath(entry.path).then((failure) => {
            if (failure !== '')
              this.deps.logger.warn('A download could not be opened', { failure });
          });
        }
        break;
      case 'folder':
        if (existsSync(entry.path)) shell.showItemInFolder(entry.path);
        else void shell.openPath(expandFolder(this.deps.folder()));
        break;
      case 'retry':
        if (entry.state === 'cancelled' || entry.state === 'interrupted') {
          this.remove(entry);
          // The download starts again in its own session, such as that of its workspace.
          const session = entry.session ?? this.deps.webSession(entry.privateWindow);
          // The file of a canceled download goes away a moment after it ends, on Windows often
          // only after a click on Try again; the download takes its name once it has.
          void (entry.state === 'cancelled' ? gone(entry.file) : Promise.resolve()).then(() =>
            session.downloadURL(entry.url),
          );
        }
        break;
      case 'remove':
        if (entry.state !== 'progressing') this.remove(entry);
        break;
    }
    this.changed();
  }

  /** Removes a download from the list; its file stays. */
  private remove(entry: Entry): void {
    this.entries.splice(this.entries.indexOf(entry), 1);
    if (entry.dbId === undefined) return;
    this.deps.data.call('removeDownloads', [entry.dbId]).catch((error: unknown) => {
      this.deps.logger.warn('A download was not removed from the list', { error: String(error) });
    });
  }

  private save(entry: Entry): void {
    if (entry.dbId === undefined) return;
    this.deps.data
      .call('updateDownload', entry.dbId, entry.received, entry.total, entry.state)
      .catch((error: unknown) => {
        this.deps.logger.warn('A download was not saved', { error: String(error) });
      });
  }

  /** The panel of regular or private windows, each with only their own downloads. */
  private panel(anchor: OverlayAnchor, privateWindow: boolean): OverlayContent {
    return {
      kind: 'downloads',
      anchor,
      items: this.entries
        .filter((entry) => entry.privateWindow === privateWindow)
        .slice(0, shownDownloads)
        .map((entry) => ({
          id: entry.id,
          name: basename(entry.path).slice(0, 1000),
          state: entry.state,
          received: entry.received,
          total: entry.total,
          paused: entry.paused,
          exists: entry.state === 'completed' && existsSync(entry.path),
        })),
    };
  }

  /** Brings the open panels and the downloads buttons up to date, a few times a second. */
  private changed(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      for (const window of this.deps.windows.all) {
        const overlay = existingOverlay(window);
        const anchor = this.anchors.get(window);
        if (overlay?.content?.kind === 'downloads' && anchor !== undefined) {
          overlay.update(this.panel(anchor, window.isPrivate));
        }
      }
      this.deps.windows.refreshShells();
    }, refreshInterval);
  }
}
