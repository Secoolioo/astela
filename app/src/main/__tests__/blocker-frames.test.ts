import type {
  IpcMainEvent,
  IpcMainInvokeEvent,
  Session,
  WebContents,
  WebFrameMain,
} from 'electron';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import type { ContentBlocker, FrameRules } from '../../platform/blocker/content-blocker.ts';
import { blockerFrames } from '../blocker-frames.ts';
import { wrap } from '../page-scripts.ts';

const web = {} as Session;
const page = { session: web } as WebContents;
const reader = { session: web } as WebContents;
const frame = {
  url: 'https://news.example/story',
  origin: 'https://news.example',
  parent: null,
  top: { url: 'https://news.example/story', origin: 'https://news.example' },
} as unknown as WebFrameMain;

/** The request of a frame preload as it starts, whose answer is its return value. */
function start(sender: WebContents): IpcMainEvent & { returnValue: unknown } {
  return { sender, senderFrame: frame, returnValue: undefined } as unknown as IpcMainEvent & {
    returnValue: unknown;
  };
}

/** The report of a frame's elements. */
function report(sender: WebContents): IpcMainInvokeEvent {
  return { sender, senderFrame: frame } as unknown as IpcMainInvokeEvent;
}

/** A page script of procedural rules, as the build writes it, that gives back its rules. */
const echo = 'exports.run = function (rules) { return rules; };';

/** A content blocker whose engine has loaded and gives every frame the rules of `rules()`. */
function blockerWith(rules: () => FrameRules): ContentBlocker {
  return {
    loading: () => undefined,
    frameRules: rules,
    elementRules: () => '',
  } as unknown as ContentBlocker;
}

/** The answer to a frame of a web page that starts, once it has come. */
async function answer(frames: ReturnType<typeof blockerFrames>): Promise<unknown> {
  const request = start(page);
  frames.frame(request);
  await vi.waitFor(() => expect(request.returnValue).toBeDefined());
  return request.returnValue;
}

describe('blockerFrames', () => {
  it('gives the frames of web pages their rules, and those of reader views none', async () => {
    const frameRules = vi.fn(() => ({
      styles: '.ad { display: none }',
      scripts: ['mark()'],
      extended: [],
      elements: true,
    }));
    const elementRules = vi.fn(() => '.promo { display: none }');
    const blocker = {
      loading: () => undefined,
      frameRules,
      elementRules,
    } as unknown as ContentBlocker;
    const frames = blockerFrames(
      blocker,
      (session) => session === web,
      () => Promise.resolve(false),
      (contents) => contents === reader,
      Promise.resolve(echo),
    );
    const onPage = start(page);
    frames.frame(onPage);
    await vi.waitFor(() =>
      expect(onPage.returnValue).toStrictEqual({
        styles: '.ad { display: none }',
        scripts: ['mark()'],
        elements: true,
        blockCookies: false,
      }),
    );
    // A reader view gets its answer at once: no hiding rule, no scriptlet and no report.
    const onReader = start(reader);
    frames.frame(onReader);
    expect(onReader.returnValue).toStrictEqual({
      styles: '',
      scripts: [],
      elements: false,
    });
    const elements = { classes: ['promo'], ids: [], hrefs: [] };
    expect(await frames.elements(report(page), elements)).toBe('.promo { display: none }');
    expect(await frames.elements(report(reader), elements)).toBe('');
    expect(frameRules).toHaveBeenCalledTimes(1);
    expect(elementRules).toHaveBeenCalledTimes(1);
  });

  it('gives the page script of procedural rules, with them, only to a frame whose rules hold any', async () => {
    const extended = [
      { ast: { type: 'class', content: '.promo' }, attribute: 'hidden-promo' },
      {
        ast: { type: 'class', content: '.box' },
        directive: { type: 'pseudo-class', name: 'remove' },
      },
    ];
    let rules: FrameRules = {
      styles: '[hidden-promo] { display: none }',
      scripts: [],
      extended,
      elements: true,
    };
    const { promise: read, resolve: readDone } = Promise.withResolvers<string>();
    const frames = blockerFrames(
      blockerWith(() => rules),
      (session) => session === web,
      () => Promise.resolve(false),
      () => false,
      read,
    );
    // A frame whose rules hold procedural rules waits for the script, which is read once.
    const early = start(page);
    frames.frame(early);
    await new Promise((done) => setTimeout(done, 10));
    expect(early.returnValue).toBeUndefined();
    readDone(echo);
    await vi.waitFor(() => expect(early.returnValue).toBeDefined());
    expect(early.returnValue).toStrictEqual({
      styles: '[hidden-promo] { display: none }',
      scripts: [],
      procedural: wrap(echo, extended),
      elements: true,
      blockCookies: false,
    });
    // The code runs the script with the rules as data: here the script gives them back.
    const { procedural } = early.returnValue as { procedural: string };
    expect(runInNewContext(procedural, {})).toEqual(extended);
    expect(await answer(frames)).toStrictEqual(early.returnValue);
    // A frame without procedural rules, also of a site without blocking, gets no script.
    rules = { styles: '.ad { display: none }', scripts: ['mark()'], extended: [], elements: true };
    expect(await answer(frames)).toStrictEqual({
      styles: '.ad { display: none }',
      scripts: ['mark()'],
      elements: true,
      blockCookies: false,
    });
    rules = { styles: '', scripts: [], extended: [], elements: false };
    expect(await answer(frames)).toStrictEqual({
      styles: '',
      scripts: [],
      elements: false,
      blockCookies: false,
    });
  });

  it('answers a frame without waiting for the script when it has no procedural rules, and without the script when it could not be read', async () => {
    const extended = [{ ast: { type: 'class', content: '.promo' }, attribute: 'hidden-promo' }];
    let rules: FrameRules = { styles: '', scripts: [], extended: [], elements: true };
    const blocker = blockerWith(() => rules);
    const never = new Promise<string>(() => undefined);
    const waiting = blockerFrames(
      blocker,
      () => true,
      () => Promise.resolve(false),
      () => false,
      never,
    );
    expect(await answer(waiting)).toStrictEqual({
      styles: '',
      scripts: [],
      elements: true,
      blockCookies: false,
    });
    // A package without the script still gives the frame its other rules.
    const missing = blockerFrames(
      blocker,
      () => true,
      () => Promise.resolve(false),
      () => false,
      Promise.reject(new Error('ENOENT')),
    );
    rules = { styles: '[hidden-promo] { display: none }', scripts: [], extended, elements: true };
    expect(await answer(missing)).toStrictEqual({
      styles: '[hidden-promo] { display: none }',
      scripts: [],
      elements: true,
      blockCookies: false,
    });
  });
});
