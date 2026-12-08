import { ipcMain, type WebContents, type WebFrameMain } from 'electron';
import {
  activates,
  activationLifespan,
  Activations,
} from '../../domain/navigation/popup-activation.ts';
import { externalLinkKind } from '../../domain/permissions/external-links.ts';

/**
 * The inputs that people gave the web pages lately, which let each page open one window: the
 * pop-up blocker of the code for web pages uses them up (`popup-blocker.ts`). Electron runs no
 * pop-up blocker of its own and tells the window open handler nothing about a click, so the
 * browser process watches the input itself.
 */
export const pageActivations = new Activations<WebContents>(() => performance.now());

/** The pages whose input is followed; only their reports count. */
const followed = new WeakSet<WebContents>();

/** Whether the browser process listens to the reports of the frame preload. */
let listening = false;

/** A link to another program that a frame followed, the origin of that frame, and when. */
interface FollowedLink {
  readonly url: string;
  readonly origin: string;
  readonly at: number;
}

/**
 * The links to other programs that the frames of each page followed lately, newest last:
 * Chromium asks about such a link only once its navigation has started, without the frame that
 * started it, and the window open handler names no frame at all.
 */
const followedLinks = new WeakMap<WebContents, FollowedLink[]>();

/** How many links of a page wait for Chromium to ask about them. */
const keptLinks = 8;

/**
 * Takes note of a link to another program that a frame of a page followed.
 * @param contents - The page.
 * @param url - The address of the link.
 * @param origin - The origin of the frame, if it is still there.
 */
function noteLink(contents: WebContents, url: string, origin: string | undefined): void {
  if (externalLinkKind(url) === undefined) return;
  const noted = origin ?? 'null';
  // The click on a link and the navigation that it starts note the link once.
  const links = (followedLinks.get(contents) ?? []).filter(
    (link) => link.url !== url || link.origin !== noted,
  );
  links.push({ url, origin: noted, at: performance.now() });
  followedLinks.set(contents, links.slice(-keptLinks));
}

/**
 * Follows the input that people give a web page: presses of the mouse in any of its frames, also
 * in the frames of other sites, touches and taps, which only its top frame reports, and the
 * clicks that its frames report with an activation and that no input event showed. Its keys
 * come from its window, which knows which of them it took as shortcuts (`web-pages.ts`). A new
 * document starts without the input of the one before, as in Chromium. It also notes which
 * frame follows a link to another program: the one that starts the navigation to it, also
 * through a redirect, or that reports a click on it.
 * @param contents - The page.
 */
export function followActivation(contents: WebContents): void {
  followed.add(contents);
  if (!listening) {
    listening = true;
    // The frame preload reports a click that gave its page an activation, as the frame knows
    // it, such as the click of a screen reader, which no input event here shows, with the
    // address of the link that the click followed, if any.
    ipcMain.on('page.activation', (event, link: unknown) => {
      if (!followed.has(event.sender)) return;
      const origin = event.senderFrame?.origin;
      pageActivations.activate(event.sender, origin);
      if (typeof link === 'string') noteLink(event.sender, link, origin);
    });
  }
  const activate = (input: { readonly type: string }): void => {
    if (input.type !== 'keyDown' && activates(input)) pageActivations.activate(contents);
  };
  contents.on('before-mouse-event', (_event, mouse) => activate(mouse));
  contents.on('input-event', (_event, input) => activate(input));
  // The click that led to another document, such as that of a link in the same tab, lets the
  // new document open nothing.
  contents.on('did-navigate', () => pageActivations.clear(contents));
  const started = (details: {
    readonly url: string;
    readonly initiator?: WebFrameMain | null;
  }): void => noteLink(contents, details.url, details.initiator?.origin);
  contents.on('will-frame-navigate', started);
  contents.on('will-redirect', started);
}

/**
 * The origin of the frame of a page that follows a link to another program, which the question
 * names: the frame that started the navigation to it or reported a click on it, which counts
 * once and only for as long as an input lets a page open a window. A window that a script opens
 * names no frame: it comes from the page itself only while no frame of another origin is in the
 * page, and from no known frame otherwise.
 * @param contents - The page, which is not destroyed.
 * @param url - The address of the link, as Chromium reports it.
 * @returns The origin, `null` for a frame without one, or `undefined` when it cannot be known.
 */
export function linkOrigin(contents: WebContents, url: string): string | undefined {
  const links = followedLinks.get(contents) ?? [];
  const since = performance.now() - activationLifespan;
  const at = links.findLastIndex((link) => link.url === url && link.at >= since);
  if (at !== -1) return links.splice(at, 1)[0]?.origin;
  const own = contents.mainFrame.origin;
  return contents.mainFrame.framesInSubtree.every((frame) => frame.origin === own)
    ? own
    : undefined;
}
