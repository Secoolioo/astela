import type { IpcMainEvent, IpcMainInvokeEvent, Session, WebContents } from 'electron';
import * as v from 'valibot';
import type { ContentBlocker } from '../platform/blocker/content-blocker.ts';
import { wrap } from './page-scripts.ts';

/** What a frame may report: bounded lists of short strings. */
const FrameElements = v.strictObject({
  classes: v.pipe(v.array(v.pipe(v.string(), v.maxLength(512))), v.maxLength(1000)),
  ids: v.pipe(v.array(v.pipe(v.string(), v.maxLength(512))), v.maxLength(1000)),
  hrefs: v.pipe(v.array(v.pipe(v.string(), v.maxLength(512))), v.maxLength(1000)),
});

/** What a frame that starts gets for the rules of its address. */
interface FrameAnswer {
  /** The hiding rules, as a style sheet. */
  readonly styles: string;
  /** The scriptlets. */
  readonly scripts: readonly string[];
  /**
   * The page script that applies the procedural rules, with them, which the frame runs in the
   * world of the scriptlets; only a frame that has such rules gets it.
   */
  readonly procedural?: string;
  /** Whether the frame should report its elements for the generic hiding rules. */
  readonly elements: boolean;
  /** Whether the frame belongs to another site than its page and finds no cookies. */
  readonly blockCookies?: boolean;
}

/** The answers of the content blocker to the frames of web pages. */
export interface BlockerFrames {
  /**
   * Answers the synchronous request of a frame that starts with its rules.
   * @param event - The request of the frame preload.
   */
  frame(event: IpcMainEvent): void;
  /**
   * Answers the report of a frame's elements with the rules for them.
   * @param event - The report.
   * @param payload - The classes, ids and links of the frame.
   * @returns A style sheet; empty when nothing applies.
   */
  elements(event: IpcMainInvokeEvent, payload: unknown): Promise<string>;
}

/**
 * Connects the content blocker to the frames of web pages. Every web frame runs the frame
 * preload, which asks for its rules once, synchronously, so scriptlets run before the page's
 * own scripts, and later reports its elements. The answers depend only on the frame's own
 * address, which the browser process reads from the frame instead of trusting the message,
 * and frames of the browser's own pages get nothing. A frame whose rules hold procedural rules
 * also gets the page script that applies them, with the rules, to run in the world of the
 * scriptlets; the frame preload itself carries no evaluator of them (ADR 0076). The channels
 * themselves are there from the start (`web-frames.ts`); these answers load with the code for
 * the requests of web pages.
 * @param blocker - The content blocker.
 * @param isWebSession - Tells whether a session holds web content.
 * @param blocksCookies - Whether an embedded frame of another site than its page gets no
 *   cookies, by the origins of the frame and the page.
 * @param isReaderView - Whether a page is a reader view: its document has no script and no
 *   element of the page, so no rule may touch it, and its frames get none.
 * @param procedural - The source of the page script that applies procedural rules, read once
 *   as this code loads, so that it is at hand for the answers, which no frame reads again. A
 *   frame gets its other rules without it when it could not be read.
 */
export function blockerFrames(
  blocker: ContentBlocker,
  isWebSession: (session: Session) => boolean,
  blocksCookies: (origin: string, topOrigin: string, session: Session) => Promise<boolean>,
  isReaderView: (contents: WebContents) => boolean,
  procedural: Promise<string>,
): BlockerFrames {
  const script = procedural.catch(() => undefined);
  return {
    frame(event) {
      if (isReaderView(event.sender)) {
        event.returnValue = { styles: '', scripts: [], elements: false } satisfies FrameAnswer;
        return;
      }
      const frame = isWebSession(event.sender.session) ? event.senderFrame : null;
      const url = frame?.url ?? '';
      const top = topUrl(frame);
      // Only an embedded frame can be another site than its page. Frames without an address
      // of their own, such as about:blank ones that a script fills, have the origin of the
      // frame that made them, so they count as its site. When the answer fails, the frame
      // gets no cookies.
      const cookies =
        frame === null || frame.parent === null
          ? Promise.resolve(false)
          : blocksCookies(originOf(frame), originOf(frame.top), event.sender.session).catch(
              () => true,
            );
      // The first page after the start can come before the engine has loaded. Its frame waits
      // for the engine, at most a second, so that its rules apply before its own scripts run.
      const loading = url === '' ? undefined : blocker.loading();
      let timer: NodeJS.Timeout | undefined;
      const ready =
        loading === undefined
          ? Promise.resolve()
          : Promise.race([loading, new Promise((done) => (timer = setTimeout(done, 1000)))]);
      void Promise.all([ready, cookies]).then(async ([, blockCookies]) => {
        clearTimeout(timer);
        const { extended, ...rules } = blocker.frameRules(url, top);
        // Only a frame with procedural rules gets the script that applies them.
        const source = extended.length > 0 ? await script : undefined;
        event.returnValue = {
          ...rules,
          ...(source === undefined ? {} : { procedural: wrap(source, extended) }),
          blockCookies,
        } satisfies FrameAnswer;
      });
    },
    async elements(event, payload) {
      const elements = v.safeParse(FrameElements, payload);
      if (!elements.success || !isWebSession(event.sender.session) || isReaderView(event.sender)) {
        return '';
      }
      const url = event.senderFrame?.url ?? '';
      const top = topUrl(event.senderFrame);
      // A frame reports each element once, so a report that comes while the engine loads waits.
      await blocker.loading()?.catch(() => undefined);
      return blocker.elementRules(url, top, elements.output);
    },
  };
}

/** The origin of a frame; a frame that is gone has an opaque one. */
function originOf(frame: Electron.WebFrameMain | null | undefined): string {
  try {
    return frame?.origin ?? 'null';
  } catch {
    return 'null';
  }
}

/** The address of the page that a frame belongs to; a frame that is gone has none. */
function topUrl(frame: Electron.WebFrameMain | null | undefined): string {
  try {
    return frame?.top?.url ?? '';
  } catch {
    return '';
  }
}
