import { shell, type WebContents } from 'electron';
import { externalLinkKind } from '../domain/permissions/external-links.ts';
import type { Logger } from '../kernel/logging/logger.ts';
import type { BrowserWindowController } from '../platform/electron/browser-window.ts';
import type { IpcRouter } from '../platform/electron/ipc-router.ts';
import type { OverlayOptions, WindowOverlay } from '../platform/electron/overlay.ts';
import type { OverlayAnchor } from '../shared/ipc/overlay-anchor.ts';
import { AnswerExternalLink } from '../shared/ipc/overlay-contracts.ts';
import { overlayBySender, overlayOf, questionKeys, track } from './overlays.ts';

/** The questions of links that want to open another program, in the overlay of their window. */
export interface ExternalLinkPrompts {
  /**
   * Asks whether a link of a page may open another program. A question that waits for the one
   * before it in the window shows once that one is answered; the same link of a page asks once.
   * @param window - The window of the page.
   * @param contents - The page, the window's visible tab.
   * @param url - The address of the link as the system gets it, which {@link externalLinkKind}
   *   offers.
   * @param site - The site of the frame that follows the link, which the question names.
   */
  ask(window: BrowserWindowController, contents: WebContents, url: string, site: string): void;
}

/** A question of a page. */
interface Question {
  /** The number of the question, which its answer names. */
  readonly id: number;
  readonly contents: WebContents;
  readonly url: string;
  /** The address of the page that the link was followed on; a question ends when it changes. */
  readonly page: string;
  /** The site of the frame that follows the link. */
  readonly site: string;
  readonly link: NonNullable<ReturnType<typeof externalLinkKind>>;
}

/** How many questions of a window wait for the one that shows. */
export const queueLimit = 5;

/**
 * The questions of links to other programs. They load with the first link. Open takes a click
 * only after the question has shown for a moment: its page keeps the button disabled until then,
 * as for the sign-in prompt, so that a key held down or the second click of a double click cannot
 * confirm it.
 * @param overlay - What the overlays of all windows share.
 * @param router - IPC router.
 * @param logger - Logger.
 */
export function externalLinkPrompts(
  overlay: OverlayOptions,
  router: IpcRouter,
  logger: Logger,
): ExternalLinkPrompts {
  const queues = new WeakMap<WindowOverlay, Question[]>();
  /** The window of each overlay that asked. */
  const windows = new WeakMap<WindowOverlay, BrowserWindowController>();
  let questions = 0;

  const showNext = (window: BrowserWindowController, target: WindowOverlay): void => {
    const queue = queues.get(target) ?? [];
    for (let next = queue[0]; next !== undefined; next = queue[0]) {
      if (target.content?.kind === 'externalLink' && target.content.id === next.id) return;
      // A page that left, went to another document or is no longer shown has nobody to ask.
      if (!current(window, next)) {
        queue.shift();
        continue;
      }
      // Something else that people answer, such as a question of a permission, shows first.
      if (!target.yieldsToQuestions) {
        target.whenIdle(() => showNext(window, target));
        return;
      }
      const question = next;
      const gone = (): void => {
        // A closed tab takes its question with it.
        const at = queue.indexOf(question);
        const showing =
          target.content?.kind === 'externalLink' && target.content.id === question.id;
        if (at !== -1) queue.splice(at, 1);
        if (showing) target.close();
        else if (at === 0) showNext(window, target);
      };
      question.contents.once('destroyed', gone);
      target.open(
        {
          kind: 'externalLink',
          id: question.id,
          site: question.site,
          link: question.link,
          address: question.url.length > 300 ? `${question.url.slice(0, 299)}…` : question.url,
          ...paneOf(window, question.contents),
        },
        {
          keys: questionKeys,
          onClose: () => {
            question.contents.off('destroyed', gone);
            // Closed without an answer: nothing opens.
            if (queue[0] === question) queue.shift();
            // The overlay finishes closing before it shows the next question.
            setTimeout(() => showNext(window, target), 0);
          },
        },
      );
      track(window, target);
      return;
    }
  };

  router.handle(AnswerExternalLink, ({ id, open }, { sender }) => {
    const target = overlayBySender(sender.id);
    const queue = target === undefined ? undefined : queues.get(target);
    const question = queue?.[0];
    if (
      target?.content?.kind !== 'externalLink' ||
      queue === undefined ||
      question === undefined ||
      question.id !== id
    ) {
      return null;
    }
    queue.shift();
    target.close();
    const window = windows.get(target);
    if (open && window !== undefined && current(window, question)) {
      shell.openExternal(question.url).catch((error: unknown) => {
        logger.warn('A link to another program did not open', { error: String(error) });
      });
    }
    return null;
  });

  return {
    ask(window, contents, url, site) {
      const link = externalLinkKind(url);
      if (link === undefined || window.activeTabContents !== contents) return;
      const page = contents.getURL();
      const target = overlayOf(window, overlay, router);
      windows.set(target, window);
      let queue = queues.get(target);
      if (queue === undefined) {
        queue = [];
        queues.set(target, queue);
      }
      if (queue.some((waiting) => waiting.contents === contents && waiting.url === url)) return;
      if (queue.length >= queueLimit) return;
      queue.push({ id: questions++, contents, url, page, site, link });
      if (queue.length === 1) showNext(window, target);
    },
  };
}

/** Whether the page of a question still shows, as the same document of its window. */
function current(window: BrowserWindowController, question: Question): boolean {
  return (
    !question.contents.isDestroyed() &&
    window.activeTabContents === question.contents &&
    question.contents.getURL() === question.page
  );
}

/**
 * The side of a split view that a page shows in, over which its question shows; nothing while
 * the window shows one page.
 */
function paneOf(window: BrowserWindowController, contents: WebContents): { pane?: OverlayAnchor } {
  const pane = window.paneOf(contents);
  return pane === undefined ? {} : { pane };
}
