import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { givePrompt, guardCredentials, watchKeySystems } from '../page-world.ts';

/** What the fake container of credentials was asked for. */
const calls: { method: string; options: unknown }[] = [];

/**
 * A container of credentials as Chromium's without an authenticator: a request waits until
 * its signal aborts it, with the signal's reason.
 */
class FakeCredentials {
  create(options?: { signal?: AbortSignal }): Promise<unknown> {
    return FakeCredentials.wait('create', options);
  }
  get(options?: { signal?: AbortSignal }): Promise<unknown> {
    return FakeCredentials.wait('get', options);
  }
  private static wait(method: string, options?: { signal?: AbortSignal }): Promise<unknown> {
    calls.push({ method, options });
    const signal: unknown = options?.signal;
    if (signal !== undefined && !(signal instanceof AbortSignal)) {
      return Promise.reject(new TypeError('The signal is none.'));
    }
    return new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    });
  }
}

/** The functions of the fake container, which each test puts back. */
const descriptors = Object.getOwnPropertyDescriptors(FakeCredentials.prototype);

/** A function of a prototype as it is now, such as the wrapper in place of the original. */
function member(prototype: object, name: string): (...args: unknown[]) => unknown {
  const value: unknown = Reflect.get(prototype, name);
  if (typeof value !== 'function') throw new Error(`${name} is no function`);
  return value as (...args: unknown[]) => unknown;
}

/** The name of the error that a request ended with. */
function outcome(request: Promise<unknown>): Promise<string> {
  return request.then(
    () => 'resolved',
    (error: unknown) => (error instanceof DOMException ? error.name : String(error)),
  );
}

/** Throws, as Electron's `prompt()` does. */
function notSupported(): never {
  throw new Error('prompt() is not supported.');
}

/** A new `prompt()` of Electron, as a window gets it, which is native code. */
function electronPrompt(): unknown {
  return Object.defineProperty(notSupported.bind(undefined), 'name', { value: 'prompt' });
}

/**
 * A `prompt()` that a page gives a window itself, such as one with a dialog of its own; it is
 * named `prompt`, as Electron's is, so only its text tells it apart.
 */
const ownPrompt = { prompt: (): string => 'own' }.prompt;

/** Throws, as a window of another origin does at every look at what it holds. */
function refuse(): never {
  throw new DOMException('Blocked a frame from accessing a cross-origin frame.', 'SecurityError');
}

describe('guardCredentials', () => {
  let reports: string[];
  let cancel: (id: number) => void;
  const credentials = new FakeCredentials();

  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    reports = [];
    vi.stubGlobal('CredentialsContainer', FakeCredentials);
    cancel = guardCredentials((event, id) => reports.push(`${event} ${String(id)}`));
  });

  afterEach(() => {
    Object.defineProperties(FakeCredentials.prototype, descriptors);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('keeps the name, the length and the native text of the functions', () => {
    const create = member(FakeCredentials.prototype, 'create');
    const original: unknown = descriptors.create?.value;
    expect(create).not.toBe(original);
    expect(create.name).toBe('create');
    expect(create.length).toBe(1);
    expect(Function.prototype.toString.call(create)).toMatch(/\[native code\]/);
  });

  it('ends a request of a security key with the site timeout, as NotAllowedError', async () => {
    const request = outcome(credentials.create({ publicKey: { timeout: 3000 } } as never));
    expect(reports).toEqual(['start 0']);
    await vi.advanceTimersByTimeAsync(2999);
    expect(reports).toEqual(['start 0']);
    await vi.advanceTimersByTimeAsync(1);
    expect(await request).toBe('NotAllowedError');
    expect(reports).toEqual(['start 0', 'end 0']);
  });

  it('lets the browser cancel a request, and the site abort it with its own reason', async () => {
    const cancelled = outcome(credentials.get({ publicKey: {} } as never));
    cancel(0);
    expect(await cancelled).toBe('NotAllowedError');
    const site = new AbortController();
    const aborted = outcome(credentials.get({ publicKey: {}, signal: site.signal } as never));
    site.abort();
    expect(await aborted).toBe('AbortError');
    expect(reports).toEqual(['start 0', 'end 0', 'start 1', 'end 1']);
    // A request without a timeout of its own waits for an answer.
    const waiting = credentials.get({ publicKey: {} } as never);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(reports.at(-1)).toBe('start 2');
    cancel(2);
    expect(await outcome(waiting)).toBe('NotAllowedError');
  });

  it('leaves the requests that come while one waits to Chromium, which refuses them', async () => {
    const waiting = outcome(credentials.get({ publicKey: {} } as never));
    // A page that asks again and again reports one request, however often it asks.
    const again = Array.from({ length: 1000 }, () => ({ publicKey: {} }));
    for (const options of again) void credentials.get(options as never).catch(() => undefined);
    expect(reports).toEqual(['start 0']);
    expect(calls.slice(1).map((call) => call.options)).toEqual(again);
    expect(calls.slice(1).every((call, index) => call.options === again[index])).toBe(true);
    cancel(0);
    expect(await waiting).toBe('NotAllowedError');
    // Once it has ended, the next request is wrapped again.
    void credentials.create({ publicKey: {} } as never).catch(() => undefined);
    expect(reports).toEqual(['start 0', 'end 0', 'start 1']);
  });

  it('leaves requests that wait for a field, ask for what is at hand or need no key', () => {
    const requests = [
      { mediation: 'conditional', publicKey: {} },
      { mediation: 'immediate', publicKey: {} },
      { password: true },
      { publicKey: {}, signal: 'not a signal' },
    ];
    for (const options of requests) void credentials.get(options as never).catch(() => undefined);
    void credentials.get();
    expect(calls.map((call) => call.options)).toEqual([...requests, undefined]);
    expect(reports).toEqual([]);
  });
});

describe('watchKeySystems', () => {
  /** A navigator whose browser supports Clear Key and no key system of DRM. */
  class FakeNavigator {
    requestMediaKeySystemAccess(keySystem: string, _configs: unknown[]): Promise<string> {
      return keySystem === 'org.w3.clearkey'
        ? Promise.resolve('access')
        : Promise.reject(new DOMException('Unsupported keySystem', 'NotSupportedError'));
    }
  }
  const navigatorDescriptors = Object.getOwnPropertyDescriptors(FakeNavigator.prototype);

  afterEach(() => {
    Object.defineProperties(FakeNavigator.prototype, navigatorDescriptors);
    vi.unstubAllGlobals();
  });

  it('keeps the name, the length, the native text and the promise of the function', async () => {
    vi.stubGlobal('Navigator', FakeNavigator);
    watchKeySystems(() => undefined);
    const wrapped = member(FakeNavigator.prototype, 'requestMediaKeySystemAccess');
    const native: unknown = navigatorDescriptors.requestMediaKeySystemAccess?.value;
    expect(wrapped).not.toBe(native);
    expect(wrapped.name).toBe('requestMediaKeySystemAccess');
    expect(wrapped.length).toBe(2);
    expect(Function.prototype.toString.call(wrapped)).toMatch(/\[native code\]/);
    const navigator = new FakeNavigator();
    expect(await navigator.requestMediaKeySystemAccess('org.w3.clearkey', [])).toBe('access');
    await expect(navigator.requestMediaKeySystemAccess('com.widevine.alpha', [])).rejects.toThrow(
      'Unsupported keySystem',
    );
  });

  it('reports the first key system that fails, once, and never Clear Key', async () => {
    vi.stubGlobal('Navigator', FakeNavigator);
    const reports: string[] = [];
    watchKeySystems((keySystem) => reports.push(keySystem));
    const navigator = new FakeNavigator();
    await navigator.requestMediaKeySystemAccess('org.w3.clearkey', []);
    expect(reports).toEqual([]);
    for (const keySystem of ['com.widevine.alpha', 'com.microsoft.playready']) {
      await navigator.requestMediaKeySystemAccess(keySystem, []).catch(() => undefined);
    }
    expect(reports).toEqual(['com.widevine.alpha']);
  });
});

describe('givePrompt', () => {
  /** What a fake window of the page's world keeps of its `prompt` and its frames. */
  interface FakeWindow {
    prompt: unknown;
    location: { protocol: string };
    document: FakeDocument;
    HTMLIFrameElement: typeof FakeFrame;
    HTMLFrameElement: typeof FakeFrame;
    HTMLObjectElement: typeof FakeFrame;
    Document: typeof FakeDocument;
    Element: typeof FakeElement;
    MutationObserver: typeof FakeObserver;
  }
  /** What an observer of a document hears of the nodes that the page added. */
  type Changes = (records: { addedNodes: FakeElement[] }[]) => void;

  class FakeElement {
    /** The frames inside the element. */
    frames: FakeFrame[] = [];
    querySelectorAll(): FakeFrame[] {
      return this.frames;
    }
  }
  class FakeDocument {
    documentElement = new FakeElement();
    defaultView: FakeWindow | null = null;
  }
  class FakeFrame extends FakeElement {
    inner: FakeWindow | 'other-origin' = 'other-origin';
    /** How often the element handed out its window or its document. */
    reads = 0;
    get contentWindow(): FakeWindow | null {
      return null;
    }
    get contentDocument(): FakeDocument | null {
      return null;
    }
  }
  /** The observers that watch a document, with that document. */
  const observers: { document: FakeDocument; changes: Changes }[] = [];
  class FakeObserver {
    changes: Changes;
    constructor(changes: Changes) {
      this.changes = changes;
    }
    observe(document: FakeDocument): void {
      observers.push({ document, changes: this.changes });
    }
  }
  /** A frame element of a realm; each realm has a class of its own, whose prototype is patched. */
  const frameClass = (): typeof FakeFrame =>
    class extends FakeFrame {
      override get contentWindow(): FakeWindow | null {
        this.reads += 1;
        return this.inner === 'other-origin' ? null : this.inner;
      }
      override get contentDocument(): FakeDocument | null {
        this.reads += 1;
        return this.inner === 'other-origin' ? null : this.inner.document;
      }
    };

  /** A window that shows an address of a protocol and has the classes of its own realm. */
  function windowOf(protocol: string): FakeWindow {
    // Each window has the document class of its own realm, as a frame's document is no `Document` of its parent.
    const RealmDocument = class extends FakeDocument {};
    const document = new RealmDocument();
    const fake: FakeWindow = {
      prompt: electronPrompt(),
      location: { protocol },
      document,
      HTMLIFrameElement: frameClass(),
      HTMLFrameElement: frameClass(),
      HTMLObjectElement: frameClass(),
      Document: RealmDocument,
      Element: FakeElement,
      MutationObserver: FakeObserver,
    };
    document.defaultView = fake;
    return fake;
  }

  /** The classes of a realm whose elements show a frame. */
  type FrameElement = 'HTMLIFrameElement' | 'HTMLFrameElement' | 'HTMLObjectElement';

  /** A frame element of a window whose content is another window, as the window's realm has it. */
  function frameIn(
    parent: FakeWindow,
    inner: FakeWindow | 'other-origin',
    element: FrameElement = 'HTMLIFrameElement',
  ): FakeFrame {
    const frame = new parent[element]();
    frame.inner = inner;
    return frame;
  }

  /** Tells every observer of a window's document that the page added nodes to it. */
  function add(parent: FakeWindow, ...nodes: FakeElement[]): void {
    for (const observer of observers) {
      if (observer.document === parent.document) observer.changes([{ addedNodes: nodes }]);
    }
  }

  const answers: string[] = [];
  const ask = (message: string, value: string): string | null => {
    answers.push(`${message}|${value}`);
    return 'answer';
  };
  let top: FakeWindow;

  beforeEach(() => {
    answers.length = 0;
    observers.length = 0;
    top = windowOf('https:');
    vi.stubGlobal('window', top);
  });
  afterEach(() => vi.unstubAllGlobals());

  /** The `prompt` that a window keeps, as a function. */
  const promptOf = (target: FakeWindow): ((...args: unknown[]) => unknown) =>
    target.prompt as (...args: unknown[]) => unknown;

  it('puts a prompt in the window that asks the browser, with the texts of the page', () => {
    givePrompt(ask, false);
    expect(promptOf(top)('Name?', 5)).toBe('answer');
    expect(promptOf(top)()).toBe('answer');
    expect(answers).toEqual(['Name?|5', '|']);
  });

  it('gives the window of a frame that shows about: the prompt when the page reaches it', () => {
    givePrompt(ask, true);
    const inner = windowOf('about:');
    const frame = frameIn(top, inner);
    expect(() => promptOf(inner)()).toThrow('prompt() is not supported.');
    expect(frame.contentWindow).toBe(inner);
    expect(promptOf(inner)('In the frame')).toBe('answer');
    // Reaching it by its document, as a page does that writes into it, gives it as well.
    const other = windowOf('about:');
    expect(frameIn(top, other).contentDocument).toBe(other.document);
    expect(promptOf(other)('In the other frame')).toBe('answer');
  });

  it('reads the window of no frame that the page adds, until the page reaches it through its element', () => {
    givePrompt(ask, true);
    // Each frame shows an empty document at first, also one that loads a document of its own,
    // whose window a document of the same origin takes over: reading that window before then
    // would keep the document from running its preload.
    const inner = windowOf('about:');
    const frame = frameIn(top, inner);
    const container = new FakeElement();
    container.frames.push(frameIn(top, windowOf('about:')));
    add(top, frame, container);
    expect([frame, ...container.frames].map((added) => added.reads)).toEqual([0, 0]);
    expect(() => promptOf(inner)()).toThrow('prompt() is not supported.');
    expect(frame.contentDocument).toBe(inner.document);
    expect(promptOf(inner)('Written')).toBe('answer');
  });

  it('keeps the prompt of a window that the page reaches again, and does not set it twice', () => {
    givePrompt(ask, true);
    const inner = windowOf('about:');
    const frame = frameIn(top, inner);
    void frame.contentWindow;
    const first = inner.prompt;
    void frame.contentDocument;
    void frame.contentWindow;
    expect(inner.prompt).toBe(first);
  });

  it('leaves a prompt that the page gave the window of a frame itself', () => {
    givePrompt(ask, true);
    const inner = windowOf('about:');
    const frame = frameIn(top, inner);
    void frame.contentWindow;
    const own = Symbol('the prompt of the page');
    inner.prompt = own;
    void frame.contentWindow;
    void frame.contentDocument;
    expect(inner.prompt).toBe(own);
  });

  it('leaves a prompt that a window had before the page reached it, as from its own preload', () => {
    givePrompt(ask, true);
    // The page gave it through the name of the frame, or the frame got it from its own preload,
    // as one that loads its document in srcdoc or from an address does.
    expect(ownPrompt.name).toBe('prompt');
    for (const protocol of ['about:', 'https:']) {
      const inner = windowOf(protocol);
      inner.prompt = ownPrompt;
      void frameIn(top, inner).contentWindow;
      void frameIn(top, inner).contentDocument;
      expect(inner.prompt).toBe(ownPrompt);
    }
  });

  it('gives the prompt again to a frame that loaded a new document, and to the frames of that', () => {
    givePrompt(ask, true);
    const inner = windowOf('about:');
    const frame = frameIn(top, inner);
    void frame.contentWindow;
    // A new document of about:blank has a realm of its own behind the same window.
    inner.prompt = electronPrompt();
    inner.HTMLIFrameElement = frameClass();
    expect(frame.contentDocument).toBe(inner.document);
    expect(promptOf(inner)('Again')).toBe('answer');
    const deeper = windowOf('about:');
    void frameIn(inner, deeper).contentWindow;
    expect(promptOf(deeper)('Deeper')).toBe('answer');
  });

  it('gives the frames of a frame the same prompt, whichever realm reaches them', () => {
    givePrompt(ask, true);
    const inner = windowOf('about:');
    void frameIn(top, inner).contentWindow;
    const deeper = windowOf('about:');
    void frameIn(inner, deeper).contentWindow;
    expect(promptOf(deeper)('Deeper')).toBe('answer');
  });

  it('gives nothing to a window of another origin, which refuses every look', () => {
    givePrompt(ask, true);
    expect(frameIn(top, 'other-origin').contentWindow).toBeNull();
    expect(frameIn(top, 'other-origin').contentDocument).toBeNull();
    const inner = windowOf('https:');
    const foreign = new Proxy(inner, {
      has: refuse,
      get: refuse,
      set: refuse,
      defineProperty: refuse,
      getOwnPropertyDescriptor: refuse,
    });
    expect(frameIn(top, foreign).contentWindow).toBe(foreign);
    expect(() => promptOf(inner)()).toThrow('prompt() is not supported.');
  });

  it('gives the prompt to a frame that the page wrote before it reached it, at the address of the page', () => {
    givePrompt(ask, true);
    // The page wrote the document of an empty frame by the frame's index, so the document shows
    // the address of the page, and reaches the frame through its element only later.
    const written = windowOf('https:');
    expect(() => promptOf(written)()).toThrow('prompt() is not supported.');
    void frameIn(top, written).contentWindow;
    expect(promptOf(written)('Written first')).toBe('answer');
    // The frames of that frame get it as well.
    const deeper = windowOf('https:');
    void frameIn(written, deeper).contentDocument;
    expect(promptOf(deeper)('Deeper')).toBe('answer');
  });

  it('gives the prompt through the elements of frames and objects as well', () => {
    givePrompt(ask, true);
    for (const element of ['HTMLFrameElement', 'HTMLObjectElement'] as const) {
      const inner = windowOf('about:');
      expect(frameIn(top, inner, element).contentDocument).toBe(inner.document);
      expect(promptOf(inner)(element)).toBe('answer');
      // Also the elements of the frame's own realm hand it over.
      const deeper = windowOf('about:');
      expect(frameIn(inner, deeper, element).contentWindow).toBe(deeper);
      expect(promptOf(deeper)(element)).toBe('answer');
    }
  });

  it('gives no frame anything where the children are not asked for', () => {
    givePrompt(ask, false);
    const inner = windowOf('about:');
    void frameIn(top, inner).contentWindow;
    expect(() => promptOf(inner)()).toThrow('prompt() is not supported.');
  });
});
