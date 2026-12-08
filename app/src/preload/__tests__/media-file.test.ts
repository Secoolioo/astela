import { describe, expect, it, vi } from 'vitest';
import {
  playMediaFile,
  type MediaFileDocument,
  type MediaFileTab,
  type MediaFileVideo,
} from '../media-file.ts';

/** The video of a media document, which plays unless the rule for sound refuses it. */
class FakeVideo implements MediaFileVideo {
  autoplay = true;
  paused = true;
  played = { length: 0, start: () => 0, end: () => 0 };
  /** Why the rule for sound refuses the next start, if it does. */
  refusal: DOMException | undefined;
  readonly play = vi.fn(async (): Promise<void> => {
    if (this.refusal !== undefined) throw this.refusal;
    this.paused = false;
    await Promise.resolve();
  });
}

/** The document of a top frame, whose type the tests set. */
class FakeDocument extends EventTarget implements MediaFileDocument {
  readonly contentType: string;
  readonly video = new FakeVideo();
  constructor(contentType: string) {
    super();
    this.contentType = contentType;
  }
  querySelector(): MediaFileVideo | null {
    return this.video;
  }
  /** Chromium parses the document, as it commits. */
  parse(): void {
    this.dispatchEvent(new Event('DOMContentLoaded'));
  }
}

/** The tab of a page, as the browser process knows it. */
class FakeTab implements MediaFileTab {
  /** Whether the window shows the tab. */
  visible: boolean;
  readonly shown = vi.fn((): boolean => this.visible);
  readonly loadAgain = vi.fn<() => void>();
  private readonly listeners: (() => void)[] = [];
  constructor(visible: boolean) {
    this.visible = visible;
  }
  whenShown(listener: () => void): void {
    this.listeners.push(listener);
  }
  /** The window shows the tab, which the browser process tells the page. */
  show(): void {
    this.visible = true;
    for (const listener of this.listeners.splice(0)) listener();
  }
}

/** Lets a start that was refused reach its handler. */
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

describe('playMediaFile', () => {
  it('starts the file of a tab that shows while Chromium parses the page', async () => {
    const page = new FakeDocument('video/webm');
    const tab = new FakeTab(true);
    playMediaFile(page, tab);
    expect(tab.shown).not.toHaveBeenCalled();
    page.parse();
    expect(tab.shown).toHaveBeenCalledTimes(1);
    expect(page.video.play).toHaveBeenCalledTimes(1);
    expect(page.video.autoplay).toBe(true);
    await settle();
    expect(tab.loadAgain).not.toHaveBeenCalled();
  });

  it.each(['audio/mpeg', 'video/mp4', 'application/ogg', 'application/vnd.apple.mpegurl'])(
    'knows %s as a file that Chromium shows by itself',
    (type) => {
      const page = new FakeDocument(type);
      playMediaFile(page, new FakeTab(true));
      page.parse();
      expect(page.video.play).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['text/html', 'image/png', 'application/pdf', 'application/json'])(
    'leaves a page of the type %s alone and asks nothing',
    (type) => {
      const page = new FakeDocument(type);
      const tab = new FakeTab(false);
      playMediaFile(page, tab);
      page.parse();
      tab.show();
      expect(tab.shown).not.toHaveBeenCalled();
      expect(page.video.play).not.toHaveBeenCalled();
      expect(page.video.autoplay).toBe(true);
    },
  );

  it('holds the file of a tab in the background until the tab shows', () => {
    const page = new FakeDocument('audio/ogg');
    const tab = new FakeTab(false);
    playMediaFile(page, tab);
    page.parse();
    expect(page.video.autoplay).toBe(false);
    expect(page.video.play).not.toHaveBeenCalled();
    tab.show();
    expect(page.video.play).toHaveBeenCalledTimes(1);
  });

  it('leaves a file that played in the background as it is when the tab shows', () => {
    const page = new FakeDocument('video/webm');
    const tab = new FakeTab(false);
    playMediaFile(page, tab);
    page.parse();
    page.video.played.length = 1;
    tab.show();
    expect(page.video.play).not.toHaveBeenCalled();
  });

  it('loads the page again when the rule for sound keeps the file from starting', async () => {
    const page = new FakeDocument('video/webm');
    const tab = new FakeTab(false);
    page.video.refusal = new DOMException('A click is needed.', 'NotAllowedError');
    playMediaFile(page, tab);
    page.parse();
    tab.show();
    await settle();
    expect(tab.loadAgain).toHaveBeenCalledTimes(1);
  });

  it('does not load the page again when the start ends otherwise', async () => {
    const page = new FakeDocument('video/webm');
    const tab = new FakeTab(true);
    page.video.refusal = new DOMException('The load stopped.', 'AbortError');
    playMediaFile(page, tab);
    page.parse();
    await settle();
    expect(tab.loadAgain).not.toHaveBeenCalled();
  });
});
