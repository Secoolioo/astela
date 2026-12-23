import {
  ipcMain,
  type IpcMainEvent,
  type SelectWebauthnAccountDetails,
  type Session,
  type WebContents,
  type WebFrameMain,
} from 'electron';
import * as v from 'valibot';
import { signInOrigin } from '../domain/passwords/sign-in-forms.ts';
import type { Logger } from '../kernel/logging/logger.ts';
import { PasswordField, PasswordSubmit } from '../shared/ipc/password-filling-contracts.ts';
import type { BlockerFrames } from './blocker-frames.ts';
import type { SecurityKeyEvent } from './webauthn-prompt.ts';

/** A field of a sign-in form that asks for the saved accounts, or `null` once it lost the focus. */
export type PasswordFieldReport = v.InferOutput<(typeof PasswordField)['payload']>;

/** What a sign-in form sent after the person typed its password. */
export type PasswordSubmitReport = v.InferOutput<(typeof PasswordSubmit)['payload']>;

/**
 * The origin whose saved passwords a frame may get, and for which a password that it sent may be
 * saved: its own, while the frame is in its page and every frame around it has the same origin of
 * http or https (ADR 0073).
 * @param frame - The frame.
 */
export function signInOriginOf(frame: WebFrameMain): string | undefined {
  if (frame.isDestroyed() || frame.detached) return undefined;
  const origins: string[] = [];
  for (let at: WebFrameMain | null = frame; at !== null; at = at.parent) origins.push(at.origin);
  return signInOrigin(origins);
}

/**
 * Where the frames of web pages report their requests for security keys and passkeys, for
 * protected video and music, and the fields and passwords of their sign-in forms.
 */
export interface FrameReports {
  /**
   * A request of a frame starts or ends; the frame preload wraps them on Linux and macOS.
   * @param contents - The page of the frame.
   * @param frame - The frame, whose origin names the site.
   * @param event - Whether the request starts or ends.
   * @param request - The frame's number of the request.
   */
  report(
    contents: WebContents,
    frame: WebFrameMain,
    event: SecurityKeyEvent,
    request: number,
  ): void;
  /**
   * A security key holds several accounts for a site, of which the person chooses one.
   * @param details - The site and the accounts, as Electron reports them.
   * @param answer - Gets the id of the chosen credential, or nothing, which cancels.
   */
  chooseAccount(
    details: SelectWebauthnAccountDetails,
    answer: (credentialId?: string) => void,
  ): void;
  /**
   * The page of a frame asked for protected playback and could not get it.
   * @param contents - The page.
   */
  protectedMedia(contents: WebContents): void;
  /**
   * A field of a sign-in form of a frame asks for the saved accounts of the frame's site, or
   * lost the focus.
   * @param contents - The page of the frame.
   * @param frame - The frame; its origin and those of the frames around it name the site.
   * @param field - Where the field lies, or `null` once it lost the focus.
   */
  passwordField(contents: WebContents, frame: WebFrameMain, field: PasswordFieldReport): void;
  /**
   * A sign-in form of a frame sent a password that the person typed.
   * @param contents - The page of the frame.
   * @param origin - The site of the form, from its frame when the report came
   *   ({@link signInOriginOf}), before the page that sent it leaves.
   * @param login - The user name and the password.
   */
  passwordSubmit(contents: WebContents, origin: string, login: PasswordSubmitReport): void;
}

/**
 * Listens to the frames of web pages, whose frame preload asks the content blocker for the
 * rules of each frame as it starts, and later reports its elements. The answers
 * (`blocker-frames.ts`) load with the code for the requests of web pages; a frame that asks
 * while that code loads waits for it, so its rules still apply before the page's own scripts
 * run. Without that code, a frame gets no rules, and never waits forever.
 * The frames also report their requests for security keys, and the sessions the accounts of a
 * key to choose from, which go to the questions for security keys, and requests for protected
 * playback that failed.
 * The frame preload also asks for the answer of `prompt()`, which the frame waits for, and
 * reports the fields of sign-in forms that people click and the passwords that they send, which
 * the browser checks against their contracts and takes the site of from the sending frame.
 * @param frames - Loads the answers, or gives the ones that have loaded.
 * @param preload - Path of the frame preload.
 * @param logger - Receives the error when the answers cannot load.
 * @param prompt - Asks the question of `prompt()` and answers the frame, always.
 * @param reports - Takes what the frames report; without it, an account of a key is never
 *   chosen, as without a listener.
 * @returns A function that adds the frame preload to a web session.
 */
export function listenToFrames(
  frames: () => Promise<BlockerFrames>,
  preload: string,
  logger: Logger,
  prompt: (event: IpcMainEvent, message: unknown, value: unknown) => void,
  reports?: FrameReports,
): (session: Session) => void {
  ipcMain.on('blocker.frame', (event) => {
    frames().then(
      (loaded) => loaded.frame(event),
      (error: unknown) => {
        logger.error('The content blocker cannot answer the frames of web pages', error);
        event.returnValue = null;
      },
    );
  });
  ipcMain.on('page.prompt', (event, message: unknown, value: unknown) => {
    prompt(event, message, value);
  });
  ipcMain.handle('blocker.elements', (event, payload: unknown) =>
    frames().then(
      (loaded) => loaded.elements(event, payload),
      () => '',
    ),
  );
  ipcMain.on('webauthn.request', (event, kind: unknown, request: unknown) => {
    const frame = event.senderFrame;
    if (
      (kind === 'start' || kind === 'end') &&
      typeof request === 'number' &&
      Number.isSafeInteger(request) &&
      request >= 0 &&
      frame !== null
    ) {
      reports?.report(event.sender, frame, kind, request);
    }
  });
  ipcMain.on('media.protected', (event, keySystem: unknown) => {
    if (typeof keySystem === 'string' && keySystem.length <= 100) {
      reports?.protectedMedia(event.sender);
    }
  });
  ipcMain.on(PasswordField.channel, (event, field: unknown) => {
    const parsed = v.safeParse(PasswordField.payload, field);
    const frame = event.senderFrame;
    if (parsed.success && frame !== null)
      reports?.passwordField(event.sender, frame, parsed.output);
  });
  ipcMain.on(PasswordSubmit.channel, (event, login: unknown) => {
    const parsed = v.safeParse(PasswordSubmit.payload, login);
    // The frame reports as its page leaves, so its site is read now, before the next page's.
    const frame = event.senderFrame;
    const origin = frame === null ? undefined : signInOriginOf(frame);
    if (parsed.success && origin !== undefined) {
      reports?.passwordSubmit(event.sender, origin, parsed.output);
    }
  });
  return (session) => {
    session.registerPreloadScript({ type: 'frame', id: 'content-blocker', filePath: preload });
    // Electron cancels a sign-in with a passkey when nobody chooses its account.
    session.on('select-webauthn-account', (_event, details, answer) => {
      if (reports === undefined) answer();
      else reports.chooseAccount(details, answer);
    });
  };
}
