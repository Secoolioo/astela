import type { WebContents, WebFrameMain } from 'electron';
import * as v from 'valibot';
import { densitySize } from '../domain/appearance/appearance.ts';
import { accountListBounds, accountsFor, saveDecision } from '../domain/passwords/sign-in-forms.ts';
import type { SettingsService } from '../domain/settings/settings-service.ts';
import type { Logger } from '../kernel/logging/logger.ts';
import type {
  BrowserWindowController,
  WindowManager,
} from '../platform/electron/browser-window.ts';
import type { DataClient } from '../platform/electron/data-service-client.ts';
import type { IpcRouter } from '../platform/electron/ipc-router.ts';
import type { OverlayOptions, WindowOverlay } from '../platform/electron/overlay.ts';
import { AnswerSavePassword, ChoosePasswordAccount } from '../shared/ipc/overlay-contracts.ts';
import { PasswordFill } from '../shared/ipc/password-filling-contracts.ts';
import { DensitySetting, PasswordsOfferToSaveSetting } from './core-settings.ts';
import {
  existingOverlay,
  overlayBySender,
  overlayOf,
  questionKeys,
  track,
  windowOfOverlay,
} from './overlays.ts';
import { passwordVault, vaultWrites } from './password-vault.ts';
import {
  signInOriginOf,
  type PasswordFieldReport,
  type PasswordSubmitReport,
} from './web-frames.ts';

/** What the sign-in forms of web pages need from the browser process. */
export interface PasswordFillingOptions {
  readonly windows: WindowManager;
  readonly overlay: OverlayOptions;
  readonly router: IpcRouter;
  /** The settings: the offer to save passwords, its policy, and the density of the lists. */
  readonly settings: Pick<SettingsService, 'get' | 'inspect'>;
  /** The data service, which keeps the sealed rows of the vault. */
  readonly data: DataClient;
  readonly logger: Logger;
}

/** The sign-in forms of the pages of tabs, as their frames report them. */
export interface PasswordFilling {
  /**
   * Lists the saved accounts of the frame's site below a field that asked for them, or closes
   * the list once the field lost the focus.
   * @param contents - The page of the frame.
   * @param frame - The frame of the field.
   * @param field - Where the field lies, or `null` once it lost the focus.
   */
  field(contents: WebContents, frame: WebFrameMain, field: PasswordFieldReport): void;
  /**
   * Asks to save, or to update, a password that a sign-in form sent, or counts the saved one
   * as used.
   * @param contents - The page of the form.
   * @param origin - The site of the form, from its frame.
   * @param login - The user name and the password.
   */
  submit(contents: WebContents, origin: string, login: PasswordSubmitReport): void;
}

/** A saved account as the list offers it: its id and user name, without its password. */
interface Account {
  readonly id: string;
  readonly username: string;
}

/** The most sites whose accounts are kept until the vault changes. */
const keptSites = 100;

/** The list of saved accounts that a window shows below a field of a sign-in form. */
interface AccountList {
  readonly contents: WebContents;
  /** The frame of the field, the only one that the chosen account goes to. */
  readonly frame: WebFrameMain;
  readonly origin: string;
  /** The ids of the accounts, in the order of the list. */
  readonly ids: readonly string[];
}

/** A question to save a password, with the password, which only the browser process holds. */
interface SaveQuestion {
  readonly id: number;
  readonly origin: string;
  readonly password: string;
  readonly privateWindow: boolean;
}

/** Whether two frames are the same document's, while both exist. */
function sameFrame(a: WebFrameMain, b: WebFrameMain): boolean {
  return a === b || (!a.isDestroyed() && !b.isDestroyed() && a.frameToken === b.frameToken);
}

/** The host of an origin with its port, as the questions name a site. */
function hostOf(origin: string): string {
  return new URL(origin).host.slice(0, 300);
}

/**
 * Where the view of a page lies in its window, in the coordinates that the overlay uses.
 * @param window - The window.
 * @param contents - The page.
 */
function pageOf(
  window: BrowserWindowController,
  contents: WebContents,
): Electron.Rectangle | undefined {
  for (const child of window.window.contentView.children) {
    if ('webContents' in child && child.webContents === contents) return child.getBounds();
  }
  return undefined;
}

/**
 * The saved accounts that the sign-in forms of tabs offer, and the question to save the
 * password of a sign-in (ADR 0073). This code loads with the first field of a sign-in form that a
 * page reports. The site always comes from the frame that reported, and a frame gets only the
 * passwords of its own origin, and only while every frame around it has that origin. The list
 * below a field holds user names; a password leaves the browser process only for the frame
 * whose field asked, once the person chose its account there. The question to save a password
 * holds the password here and shows only its user name.
 * @param options - The windows, the overlay, the settings and the vault's data.
 */
export function passwordFilling(options: PasswordFillingOptions): PasswordFilling {
  const vault = () => passwordVault(options.data, options.settings);
  const lists = new WeakMap<BrowserWindowController, AccountList>();
  /** The latest field of each window that asked for its list, while the vault looks it up. */
  const asking = new WeakMap<BrowserWindowController, { readonly frame: WebFrameMain }>();
  const questions = new WeakMap<WindowOverlay, SaveQuestion>();
  const watched = new WeakSet<WebContents>();
  let asked = 0;
  /**
   * The saved accounts of the sites whose fields asked, without their passwords, as the vault
   * held them when it last changed. The first field of a site opens every entry, as the site of
   * an entry is sealed with it; the fields after it, and those that ask while it reads, open
   * none until the vault changes.
   */
  let kept = { writes: -1, sites: new Map<string, Promise<readonly Account[]>>() };

  const accountsOf = (origin: string): Promise<readonly Account[]> => {
    const writes = vaultWrites();
    if (kept.writes !== writes || kept.sites.size >= keptSites) kept = { writes, sites: new Map() };
    const sites = kept.sites;
    let accounts = sites.get(origin);
    if (accounts === undefined) {
      accounts = vault().then(async (active) =>
        active.keyStorePresent()
          ? accountsFor(await active.lookup(origin), origin).map(({ id, username }) => ({
              id,
              username,
            }))
          : [],
      );
      sites.set(origin, accounts);
      // A vault that cannot be read now is read again for the next field.
      accounts.catch(() => sites.delete(origin));
    }
    return accounts;
  };

  const close = (window: BrowserWindowController): void => {
    lists.delete(window);
    const overlay = existingOverlay(window);
    if (overlay?.content?.kind === 'passwordAccounts') overlay.close();
  };

  // The list closes when it loses the focus that a press or the keyboard gave it, and when its
  // page leaves, below which it would fill nothing.
  const watch = (
    window: BrowserWindowController,
    overlay: WindowOverlay,
    page: WebContents,
  ): void => {
    const list = overlay.contents;
    if (list !== undefined && !watched.has(list)) {
      watched.add(list);
      list.on('blur', () => close(window));
    }
    if (watched.has(page)) return;
    watched.add(page);
    page.on('did-start-navigation', (details) => {
      const at = options.windows.forTab(page);
      if (!details.isMainFrame || details.isSameDocument || at === undefined) return;
      if (lists.get(at)?.contents === page) close(at);
    });
  };

  const show = (
    window: BrowserWindowController,
    contents: WebContents,
    frame: WebFrameMain,
    field: NonNullable<PasswordFieldReport>,
    origin: string,
    accounts: readonly Account[],
  ): void => {
    if (window.window.isDestroyed() || contents.isDestroyed()) return;
    const shown = accounts.length > 0 && window.activeTabContents === contents;
    const page = pageOf(window, contents);
    if (!shown || page === undefined || signInOriginOf(frame) !== origin) {
      if (lists.get(window)?.contents === contents) close(window);
      return;
    }
    const overlay = overlayOf(window, options.overlay, options.router);
    // A question or a popover that the overlay shows keeps it.
    if (overlay.content !== null && overlay.content.kind !== 'passwordAccounts') return;
    // A row is as high as the overlay's style sheet makes it for the density of the settings.
    const density = options.settings.get(DensitySetting);
    const rowHeight = densitySize(density, 'control-large') + densitySize(density, 'space-1');
    const bounds = accountListBounds(
      field,
      page,
      contents.getZoomFactor(),
      accounts.length,
      rowHeight,
    );
    const content = {
      kind: 'passwordAccounts' as const,
      site: hostOf(origin),
      accounts: accounts.map((account) => account.username.slice(0, 1024)),
      keyboard: field.keyboard,
    };
    if (overlay.content?.kind === 'passwordAccounts') overlay.update(content, bounds);
    else {
      overlay.open(content, {
        bounds,
        yieldsToQuestions: true,
        onClose: () => lists.delete(window),
      });
    }
    lists.set(window, { contents, frame, origin, ids: accounts.map((account) => account.id) });
    track(window, overlay);
    watch(window, overlay, contents);
    // The Down arrow key gives the list the focus, where the arrow keys and Enter choose.
    if (field.keyboard) overlay.contents?.focus();
  };

  /** Sends the chosen account to the frame of the field, if it still shows the account's site. */
  const fill = async (
    window: BrowserWindowController,
    list: AccountList,
    id: string,
  ): Promise<void> => {
    const active = await vault();
    const entry = await active.get(id);
    if (entry === undefined || entry.origin !== list.origin || list.contents.isDestroyed()) return;
    if (signInOriginOf(list.frame) !== entry.origin) return;
    list.frame.send(
      PasswordFill.channel,
      v.parse(PasswordFill.payload, { username: entry.username, password: entry.password }),
    );
    // A private window fills, but writes nothing, also not when an account was used last.
    await active.markUsed(entry.id, { privateWindow: window.isPrivate });
  };

  const ask = (
    window: BrowserWindowController,
    contents: WebContents,
    origin: string,
    login: PasswordSubmitReport,
    update: boolean,
  ): void => {
    // The question shows over the page of the form while its tab shows. A question, a prompt or
    // an editor that the overlay shows keeps it.
    if (window.window.isDestroyed() || contents.isDestroyed()) return;
    if (window.activeTabContents !== contents) return;
    const overlay = overlayOf(window, options.overlay, options.router);
    if (!overlay.yieldsToQuestions) return;
    const question: SaveQuestion = {
      id: asked++,
      origin,
      password: login.password,
      privateWindow: window.isPrivate,
    };
    const pane = window.paneOf(contents);
    overlay.open(
      {
        kind: 'savePassword',
        id: question.id,
        site: hostOf(origin),
        username: login.username,
        update,
        ...(pane === undefined ? {} : { pane }),
      },
      {
        keys: questionKeys,
        // Closed without an answer, nothing is saved, and the password is forgotten.
        onClose: () => {
          if (questions.get(overlay) === question) questions.delete(overlay);
        },
      },
    );
    questions.set(overlay, question);
    track(window, overlay);
  };

  options.router.handle(ChoosePasswordAccount, ({ index }, { sender }) => {
    const overlay = overlayBySender(sender.id);
    const window =
      overlay === undefined ? undefined : windowOfOverlay(options.windows.all, overlay);
    const list = window === undefined ? undefined : lists.get(window);
    const id = list?.ids[index];
    if (overlay?.content?.kind !== 'passwordAccounts' || window === undefined) return null;
    if (list === undefined || id === undefined) return null;
    close(window);
    fill(window, list, id).catch((error: unknown) =>
      options.logger.warn('A saved password could not be filled in', { error: String(error) }),
    );
    return null;
  });

  options.router.handle(AnswerSavePassword, ({ id, save, username }, { sender }) => {
    const overlay = overlayBySender(sender.id);
    const question = overlay === undefined ? undefined : questions.get(overlay);
    // An answer counts only for the question that it names.
    if (overlay?.content?.kind !== 'savePassword' || question?.id !== id) return null;
    questions.delete(overlay);
    overlay.close();
    if (!save) return null;
    const fields = { origin: question.origin, username, password: question.password, note: '' };
    vault()
      .then((active) => active.save(fields, { privateWindow: question.privateWindow }))
      .catch((error: unknown) =>
        options.logger.warn('The password could not be saved', { error: String(error) }),
      );
    return null;
  });

  return {
    field(contents, frame, field) {
      const window = options.windows.forTab(contents);
      if (window === undefined) return;
      if (field === null) {
        // A field that lost the focus before its list came gets none.
        const waiting = asking.get(window);
        if (waiting !== undefined && sameFrame(waiting.frame, frame)) asking.delete(window);
        // A press on the list gives it the focus before its click chooses an account.
        const list = lists.get(window);
        const focused = existingOverlay(window)?.contents?.isFocused() === true;
        if (list !== undefined && sameFrame(list.frame, frame) && !focused) close(window);
        return;
      }
      const origin = signInOriginOf(frame);
      if (origin === undefined || window.activeTabContents !== contents) return;
      const request = { frame };
      asking.set(window, request);
      accountsOf(origin)
        // A vault that cannot be read now offers nothing; the settings page tells why.
        .catch(() => [])
        .then((accounts) => {
          if (asking.get(window) !== request) return;
          asking.delete(window);
          show(window, contents, frame, field, origin, accounts);
        })
        .catch((error: unknown) =>
          options.logger.warn('The saved passwords could not be listed', { error: String(error) }),
        );
    },
    submit(contents, origin, login) {
      const window = options.windows.forTab(contents);
      // Private windows never write to the vault, so they ask nothing.
      if (window === undefined || window.isPrivate) return;
      vault()
        .then(async (active) => {
          if (!active.keyStorePresent()) return;
          const decision = saveDecision(
            await active.lookup(origin),
            { origin, ...login },
            {
              privateWindow: window.isPrivate,
              offer: options.settings.get(PasswordsOfferToSaveSetting),
              allowed: active.savingAllowed(),
            },
          );
          if (decision.kind === 'used') {
            await active.markUsed(decision.id, { privateWindow: window.isPrivate });
          } else if (decision.kind !== 'none') {
            ask(window, contents, origin, login, decision.kind === 'update');
          }
        })
        .catch((error: unknown) =>
          options.logger.warn('A sent password could not be checked', { error: String(error) }),
        );
    },
  };
}
