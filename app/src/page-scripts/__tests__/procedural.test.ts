import { parse, type AST } from '@ghostery/adblocker-extended-selectors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { run, type ProceduralRule } from '../procedural.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** An element of the fake document, with what the evaluator reads and changes of it. */
class FakeElement {
  readonly attributes = new Map<string, string>();
  removed = false;
  readonly className: string;
  readonly textContent: string;

  constructor(className: string, textContent: string) {
    this.className = className;
    this.textContent = textContent;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  remove(): void {
    this.removed = true;
  }
}

/** The root element of the fake document, which finds elements by one class and refuses others. */
class FakeRoot {
  readonly elements: FakeElement[] = [];

  querySelectorAll(query: string): FakeElement[] {
    if (!/^\.[\w-]+$/.test(query)) throw new SyntaxError(`${query} is not a valid selector`);
    return this.elements.filter(
      (element) => !element.removed && element.className.split(' ').includes(query.slice(1)),
    );
  }
}

/** The fake `MutationObserver`, which the test calls as the document changes. */
class FakeObserver {
  static readonly made: FakeObserver[] = [];
  readonly changed: () => void;
  observed: { readonly target: unknown; readonly options: MutationObserverInit } | undefined;

  constructor(changed: () => void) {
    this.changed = changed;
    FakeObserver.made.push(this);
  }

  observe(target: unknown, options: MutationObserverInit): void {
    this.observed = { target, options };
  }
}

/** A fake document with the elements of `root` in it, loading or already there. */
function fakeDocument(
  root: FakeRoot,
  readyState: DocumentReadyState,
): { readonly document: object; readonly loaded: () => void } {
  const listeners: (() => void)[] = [];
  vi.stubGlobal('Element', FakeRoot);
  vi.stubGlobal(
    'Document',
    class {
      get documentElement(): FakeRoot {
        return root;
      }
    },
  );
  const document = {
    readyState,
    // The page holds an image with that name, which the property of the document gives instead.
    documentElement: new FakeElement('named', 'Not the root'),
    addEventListener: (type: string, listener: () => void, options: unknown) => {
      expect([type, options]).toEqual(['DOMContentLoaded', { once: true }]);
      listeners.push(listener);
    },
  };
  return { document, loaded: () => listeners.splice(0).forEach((listener) => listener()) };
}

/** A parsed selector of the tests, which are all valid. */
function selector(text: string): AST {
  const ast = parse(text);
  if (ast === undefined) throw new Error(`Cannot parse ${text}`);
  return ast;
}

describe('the script of procedural rules', () => {
  it('hides and removes the elements of its rules once the document exists, and those that come later, at most every 100 ms', () => {
    vi.useFakeTimers();
    FakeObserver.made.length = 0;
    const root = new FakeRoot();
    const sponsored = new FakeElement('promo', ' Sponsored ');
    const news = new FakeElement('promo', 'News');
    const box = new FakeElement('box', 'Removed');
    root.elements.push(sponsored, news, box);
    const { document, loaded } = fakeDocument(root, 'loading');
    vi.stubGlobal('document', document);
    vi.stubGlobal('MutationObserver', FakeObserver);
    const rules: ProceduralRule[] = [
      { ast: selector('.promo:has-text(Sponsored)'), attribute: 'hidden-promo' },
      { ast: selector('.box'), directive: selector(':remove()') },
    ];
    run(rules);
    // While the document loads, nothing happens.
    expect(sponsored.attributes.size + news.attributes.size).toBe(0);
    expect(box.removed).toBe(false);
    expect(FakeObserver.made).toHaveLength(0);
    loaded();
    expect([...sponsored.attributes]).toEqual([['hidden-promo', '']]);
    expect(news.attributes.size).toBe(0);
    expect(box.removed).toBe(true);
    const [observer] = FakeObserver.made;
    expect(observer?.observed).toEqual({
      target: document,
      options: {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'id'],
      },
    });
    // An element that comes later is hidden 100 ms after the first change, once for all of them.
    const late = new FakeElement('promo', 'Sponsored later');
    root.elements.push(late);
    const setAttribute = vi.spyOn(FakeElement.prototype, 'setAttribute');
    const query = vi.spyOn(FakeRoot.prototype, 'querySelectorAll');
    observer?.changed();
    observer?.changed();
    vi.advanceTimersByTime(99);
    expect(late.attributes.size).toBe(0);
    vi.advanceTimersByTime(1);
    expect([...late.attributes]).toEqual([['hidden-promo', '']]);
    expect(query).toHaveBeenCalledTimes(rules.length);
    // Each rule handles an element once, so that its own change does not start it again.
    observer?.changed();
    vi.advanceTimersByTime(100);
    expect(setAttribute.mock.contexts).toEqual([late]);
    expect(query).toHaveBeenCalledTimes(2 * rules.length);
  });

  it('applies its rules at once in a document that exists, and a rule that the evaluator cannot handle changes nothing', () => {
    const root = new FakeRoot();
    const sponsored = new FakeElement('promo', 'Sponsored');
    root.elements.push(sponsored);
    vi.stubGlobal('document', fakeDocument(root, 'interactive').document);
    vi.stubGlobal('MutationObserver', FakeObserver);
    run([
      // The fake document refuses every selector but a class.
      { ast: selector('div:has-text(Sponsored)'), attribute: 'hidden-div' },
      { ast: selector('.promo:has-text(Sponsored)'), attribute: 'hidden-promo' },
    ]);
    expect([...sponsored.attributes]).toEqual([['hidden-promo', '']]);
  });
});
