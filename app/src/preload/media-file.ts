/**
 * A video or sound file that a tab shows by itself, for the frame preload. Chromium shows such a
 * file in a page of its own, a media document, whose video has the autoplay attribute, and the
 * document lets the videos of its page play sound without a click: it sets the rule for sound of
 * its page to `kNoUserGestureRequired` (`MediaDocument`). In Electron, such a file does not play
 * as in Chrome, for two reasons:
 *
 * - Chromium hands a page its preferences anew when the page commits with another override of
 *   the user agent than the page before it, as the first page that `loadURL` loads into a new
 *   view does, and when the theme or the fonts change. That puts the browser's rule back, before
 *   the video has the data to start by itself, so the file would wait for a click.
 * - Electron loads and plays the media of a tab in the background, where Chrome loads them only
 *   once the tab shows, and the page of such a tab counts as visible for Chromium. A file that a
 *   middle click opens would play in a tab that nobody sees.
 *
 * The preload therefore asks the browser process whether the window shows the tab while Chromium
 * parses the document. In a tab that shows, it starts the video at once, under Chromium's rule;
 * in a tab in the background, it holds the video until the browser process tells that the tab
 * shows. When the browser's rule keeps the video from starting then, the browser process loads
 * the page again, once, as the reload of a person does: that keeps the override of the user agent,
 * so the new document keeps Chromium's rule and starts as it shows, and sends no form with `POST`
 * again. The preload never gives a page a user activation, it only calls `play()` as a script of
 * the page could, so no page can do more than Chromium lets it.
 */

/** The types of the files that Chromium shows in a media document of their own. */
const mediaTypes = /^(?:audio|video)\/|^application\/(?:ogg|vnd\.apple\.mpegurl|x-mpegurl)$/i;

/** What the start reads and changes of the video of a media document. */
export type MediaFileVideo = Pick<HTMLVideoElement, 'autoplay' | 'paused' | 'played' | 'play'>;

/** What the start reads of the document of a page. */
export interface MediaFileDocument extends EventTarget {
  /** The type of the page's response, which names the file of a media document. */
  readonly contentType: string;
  /** The video of a media document, which also plays a sound file. */
  querySelector(selectors: 'video'): MediaFileVideo | null;
}

/** What the start asks the browser process about the tab of a page, and has it do. */
export interface MediaFileTab {
  /** Whether the window shows the tab now, which the browser process answers at once. */
  shown(): boolean;
  /**
   * Calls back once the window shows the tab, after it did not.
   * @param listener - Gets the call.
   */
  whenShown(listener: () => void): void;
  /** Has the browser process load the page again, for a video that the rule kept from starting. */
  loadAgain(): void;
}

/**
 * Plays the video or sound file of a media document once its tab shows, as Chrome does. Chromium
 * parses a media document as it commits, in the same task, and the page waits for the answer of
 * the browser process, so the start runs before Electron can hand the page its preferences anew.
 * @param page - The document of the top frame, before Chromium parsed it.
 * @param tab - The tab of the page, as the browser process knows it.
 */
export function playMediaFile(page: MediaFileDocument, tab: MediaFileTab): void {
  if (!mediaTypes.test(page.contentType)) return;
  page.addEventListener(
    'DOMContentLoaded',
    () => {
      const media = page.querySelector('video');
      if (media === null) return;
      const start = (): void => {
        void media.play().catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'NotAllowedError') tab.loadAgain();
        });
      };
      if (tab.shown()) {
        start();
        return;
      }
      // In a tab in the background, the file waits until the tab shows, as in Chrome, unless it
      // played meanwhile.
      media.autoplay = false;
      tab.whenShown(() => {
        if (media.paused && media.played.length === 0) start();
      });
    },
    { once: true },
  );
}
