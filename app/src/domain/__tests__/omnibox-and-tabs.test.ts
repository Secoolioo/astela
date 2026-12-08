import { describe, expect, it, vi } from 'vitest';
import { resolveOmniboxInput } from '../navigation/omnibox.ts';
import { TabService, type TabViewPort } from '../tabs/tab-service.ts';
import type { TabHistory } from '../tabs/view-history.ts';

const template = 'https://search.example/?q=%s';

describe('search shortcuts', () => {
  const engines = [{ keyword: 'ex', url: 'https://other.example/find?term=%s' }];

  it('searches with the engine of a keyword, built in or added', () => {
    expect(resolveOmniboxInput('ex astela tabs', template, { engines })?.url).toBe(
      'https://other.example/find?term=astela%20tabs',
    );
    expect(resolveOmniboxInput('@Google astela', template)?.url).toBe(
      'https://www.google.com/search?q=astela',
    );
    // A keyword alone, or inside a search, is a search with the default engine.
    expect(resolveOmniboxInput('ex', template, { engines })?.url).toBe(
      'https://search.example/?q=ex',
    );
    expect(resolveOmniboxInput('see ex here', template, { engines })?.url).toBe(
      'https://search.example/?q=see%20ex%20here',
    );
  });

  it('searches the site of a !bang at the start or the end, when !bangs are on', () => {
    const wikipedia = 'https://en.wikipedia.org/wiki/Special:Search?search=astela';
    expect(resolveOmniboxInput('!w astela', template, { bangs: true })?.url).toBe(wikipedia);
    expect(resolveOmniboxInput('astela !W', template, { bangs: true })?.url).toBe(wikipedia);
    expect(resolveOmniboxInput('!w astela', template)?.url).toBe(
      'https://search.example/?q=!w%20astela',
    );
    expect(resolveOmniboxInput('!nothing astela', template, { bangs: true })?.url).toBe(
      'https://search.example/?q=!nothing%20astela',
    );
    expect(resolveOmniboxInput('a !w b', template, { bangs: true })?.url).toBe(
      'https://search.example/?q=a%20!w%20b',
    );
  });
});

const opened = (input: string, windows = false): string | undefined => {
  const target = resolveOmniboxInput(input, template, {}, windows);
  return target?.kind === 'url' ? target.url : `search:${target?.url ?? ''}`;
};

describe('resolveOmniboxInput for local files, view-source and internal names', () => {
  it.each([
    ['file:///home/me/a.html', 'file:///home/me/a.html'],
    ['FILE:///home/me/my file.html', 'FILE:///home/me/my%20file.html'],
    ['/home/me/a.html', 'file:///home/me/a.html'],
    ['/home/me/my docs/a b.html', 'file:///home/me/my%20docs/a%20b.html'],
    ['/home/me/a#1?.html', 'file:///home/me/a%231%3F.html'],
    ['/home/me/100%.html', 'file:///home/me/100%25.html'],
  ])('opens %s on POSIX systems', (input, expected) => {
    expect(opened(input)).toBe(expected);
  });

  it.each([
    ['C:\\Users\\me\\a.html', 'file:///C:/Users/me/a.html'],
    ['C:/x/a.pdf', 'file:///C:/x/a.pdf'],
    ['d:\\my files\\a.html', 'file:///d:/my%20files/a.html'],
    ['\\\\server\\share\\a b.html', 'file://server/share/a%20b.html'],
    ['file:///C:/x/a.pdf', 'file:///C:/x/a.pdf'],
  ])('opens %s on Windows', (input, expected) => {
    expect(opened(input, true)).toBe(expected);
  });

  it.each([
    ['C:\\Users\\me\\a.html', false],
    ['/home/me/a.html', true],
    ['C:', true],
    ['C:\\', true],
    ['/', false],
    ['/ search', false],
    ['file:', false],
  ])('searches for %s where it is no path (Windows: %s)', (input, windows) => {
    expect(opened(input, windows)).toMatch(/^search:/);
  });

  it.each([
    ['view-source:https://example.com/', 'view-source:https://example.com/'],
    ['VIEW-SOURCE:http://a.test/x?y=1#z', 'view-source:http://a.test/x?y=1#z'],
    ['view-source:file:///home/me/a.html', 'view-source:file:///home/me/a.html'],
  ])('shows the source with %s', (input, expected) => {
    expect(opened(input)).toBe(expected);
  });

  it.each([
    'view-source:',
    'view-source:javascript:alert(1)',
    'view-source:data:text/html,hi',
    'view-source:app://settings/',
    'view-source:view-source:https://a.test/',
  ])('does not show the source of %s', (input) => {
    expect(opened(input)).toMatch(/^search:/);
  });

  it.each([
    ['about:settings', 'app://settings/'],
    ['chrome://settings', 'app://settings/'],
    ['chrome://settings/privacy', 'app://settings/'],
    ['about:history', 'app://history/'],
    ['chrome://history/', 'app://history/'],
    ['about:bookmarks', 'app://bookmarks/'],
    ['CHROME://Bookmarks', 'app://bookmarks/'],
    ['about:newtab', 'app://newtab/'],
    ['chrome://newtab', 'app://newtab/'],
    ['about:settings#tabs.position', 'app://settings/#tabs.position'],
    ['about:', 'app://newtab/'],
    ['chrome://', 'app://newtab/'],
    ['about:config', 'app://newtab/'],
    ['chrome://flags/#x', 'app://newtab/'],
    ['about:blank', 'about:blank'],
  ])('opens %s as %s', (input, expected) => {
    expect(opened(input)).toBe(expected);
  });

  it.each([
    'about:blank popup',
    'chrome: dark mode',
    'about:settings privacy',
    'chrome://history/ last week',
    'about:settings#a b',
  ])('searches for %s, which has a space', (input) => {
    expect(opened(input)).toMatch(/^search:/);
  });

  it.each(['about:constructor', 'chrome://__proto__', 'CHROME://Constructor/#x'])(
    'opens the new tab page for %s, which names no page of the browser',
    (input) => {
      expect(opened(input)).toBe('app://newtab/');
    },
  );

  it('keeps the page of an internal name when the platform differs', () => {
    expect(opened('about:settings', true)).toBe('app://settings/');
  });
});

describe('resolveOmniboxInput', () => {
  it.each([
    ['example.com', 'https://example.com'],
    ['  sub.example.co.uk/path?q=1 ', 'https://sub.example.co.uk/path?q=1'],
    ['localhost:3000', 'http://localhost:3000'],
    ['192.168.1.10/admin', 'http://192.168.1.10/admin'],
    ['[::1]:8080', 'http://[::1]:8080'],
    ['https://example.com/a b'.replace(' ', '%20'), 'https://example.com/a%20b'],
    ['about:blank', 'about:blank'],
    ['app://settings/#tabs.position', 'app://settings/#tabs.position'],
  ])('opens %s as a URL', (input, url) => {
    expect(resolveOmniboxInput(input, template)).toEqual({ kind: 'url', url });
  });

  it.each([
    ['how fast is astela', 'how%20fast%20is%20astela'],
    ['javascript:alert(1)', 'javascript%3Aalert(1)'],
    ['data:text/html,hi', 'data%3Atext%2Fhtml%2Chi'],
    ['singleword', 'singleword'],
    ['https://exa mple.com', 'https%3A%2F%2Fexa%20mple.com'],
    ['3.14', '3.14'],
    ['C++ templates', 'C%2B%2B%20templates'],
  ])('searches for %s', (input, encoded) => {
    expect(resolveOmniboxInput(input, template)).toEqual({
      kind: 'search',
      query: input.trim(),
      url: `https://search.example/?q=${encoded}`,
    });
  });

  it('ignores blank input', () => {
    expect(resolveOmniboxInput('   ', template)).toBeUndefined();
  });

  it('treats host:port as a host, not as a scheme', () => {
    expect(resolveOmniboxInput('example.com:8443/x', template)).toEqual({
      kind: 'url',
      url: 'https://example.com:8443/x',
    });
  });
});

class FakeViews implements TabViewPort {
  readonly log: string[] = [];
  /** The histories that tabs were made with, by tab. */
  readonly histories = new Map<string, TabHistory>();
  /** The histories that the views of tabs have now, by tab. */
  readonly now = new Map<string, TabHistory>();
  historyOf(id: string): TabHistory | undefined {
    return this.now.get(id);
  }
  create(id: string, url: string, lazy?: boolean, history?: TabHistory): void {
    this.log.push(`create ${id} ${url}${lazy === true ? ' lazy' : ''}`);
    if (history !== undefined) this.histories.set(id, history);
  }
  show(id: string): void {
    this.log.push(`show ${id}`);
  }
  destroy(id: string): void {
    this.log.push(`destroy ${id}`);
  }
  load(id: string, url: string): void {
    this.log.push(`load ${id} ${url}`);
  }
  run(id: string, action: string): void {
    this.log.push(`${action} ${id}`);
  }
  /** Whether the tabs that are asked to sleep go to sleep, as pages that are not busy do. */
  sleeps = true;
  sleep(id: string, mode: string): boolean {
    this.log.push(`sleep ${id} ${mode}`);
    return this.sleeps;
  }
}

describe('TabService', () => {
  it('opens tabs after the active one and activates them', () => {
    const views = new FakeViews();
    const tabs = new TabService(views, 'about:blank');
    const a = tabs.open('https://a.example/');
    const b = tabs.open('https://b.example/', { activate: false });
    tabs.activate(a);
    const c = tabs.open();
    expect(tabs.all.map((t) => t.id)).toEqual([a, c, b]);
    expect(tabs.active?.id).toBe(c);
    expect(views.log).toEqual([
      `create ${a} https://a.example/`,
      `show ${a}`,
      `create ${b} https://b.example/`,
      `create ${c} about:blank`,
      `show ${c}`,
    ]);
  });

  it('lines up background tabs in the order they open until another tab becomes active', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    const ids = (): string[] => tabs.all.map((t) => t.id);
    const page = tabs.open('https://page.example/');
    const other = tabs.open('https://other.example/');
    tabs.activate(page);
    const a = tabs.open('https://a.example/', { activate: false });
    const b = tabs.open('https://b.example/', { activate: false });
    expect(ids()).toEqual([page, a, b, other]);
    tabs.close(a);
    const c = tabs.open('https://c.example/', { activate: false });
    expect(ids()).toEqual([page, b, c, other]);
    expect(tabs.active?.id).toBe(page);
    const d = tabs.open('https://d.example/');
    expect(ids()).toEqual([page, d, b, c, other]);
    tabs.activate(page);
    const e = tabs.open('https://e.example/', { activate: false });
    expect(ids()).toEqual([page, e, d, b, c, other]);
  });

  it('activates the right neighbour on close, then the left one, and keeps one tab', () => {
    const views = new FakeViews();
    const tabs = new TabService(views, 'about:blank');
    const a = tabs.open('https://a.example/');
    const b = tabs.open('https://b.example/');
    const c = tabs.open('https://c.example/');
    tabs.activate(b);
    tabs.close(b);
    expect(tabs.active?.id).toBe(c);
    tabs.close(c);
    expect(tabs.active?.id).toBe(a);
    tabs.close(a);
    expect(tabs.all).toHaveLength(1);
    expect(tabs.active?.url).toBe('about:blank');
  });

  it('lets a popup close with its last tab instead of opening a new one', () => {
    let closed = 0;
    const tabs = new TabService(new FakeViews(), 'about:blank', () => (closed += 1));
    const a = tabs.open('https://a.example/');
    tabs.close(a);
    expect(tabs.all).toHaveLength(0);
    expect(closed).toBe(1);
  });

  it('closes inactive tabs without changing the active one', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    const a = tabs.open('https://a.example/');
    const b = tabs.open('https://b.example/');
    tabs.close(a);
    expect(tabs.active?.id).toBe(b);
  });

  it('reopens closed tabs in reverse order and keeps at most 25', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    expect(tabs.canReopen).toBe(false);
    for (let i = 0; i < 30; i += 1) {
      tabs.close(tabs.open(`https://${i}.example/`));
    }
    const reopened: string[] = [];
    for (let id = tabs.reopenClosed(); id !== undefined; id = tabs.reopenClosed()) {
      reopened.push(tabs.all.find((t) => t.id === id)?.url ?? '');
    }
    expect(reopened).toHaveLength(25);
    expect(reopened[0]).toBe('https://29.example/');
    expect(reopened.at(-1)).toBe('https://5.example/');
    expect(tabs.canReopen).toBe(false);
    tabs.close(tabs.open('https://again.example/'));
    expect(tabs.canReopen).toBe(true);
    tabs.reopenClosed();
    expect(tabs.canReopen).toBe(false);
  });

  it('reopens a closed tab with its history within the limits of a session', () => {
    const views = new FakeViews();
    const tabs = new TabService(views, 'about:blank');
    const id = tabs.open('https://b.example/');
    // An old entry holds more page state than the session keeps of one; the page that shows
    // holds what was typed into it.
    const big = 'A'.repeat(40 * 1024);
    views.now.set(id, {
      views: [
        {
          entries: [
            { url: 'https://a.example/', title: 'A', pageState: big },
            { url: 'https://b.example/', title: 'B', pageState: 'dHlwZWQ=' },
          ],
          index: 1,
        },
      ],
      view: 0,
    });
    tabs.close(id);
    const again = tabs.reopenClosed() ?? '';
    expect(views.histories.get(again)).toEqual({
      views: [
        {
          entries: [
            { url: 'https://a.example/', title: 'A' },
            { url: 'https://b.example/', title: 'B', pageState: 'dHlwZWQ=' },
          ],
          index: 1,
        },
      ],
      view: 0,
    });
    expect(tabs.get(again)).toMatchObject({ url: 'https://b.example/', canGoBack: true });
  });

  it('forgets the histories of closed tabs when the whole history is cleared', () => {
    const views = new FakeViews();
    const tabs = new TabService(views, 'about:blank');
    const id = tabs.open('https://b.example/');
    views.now.set(id, {
      views: [
        { entries: [{ url: 'https://b.example/', title: 'B', pageState: 'eA==' }], index: 0 },
      ],
      view: 0,
    });
    tabs.close(id);
    tabs.edit((strip) => strip.forgetHistories());
    const again = tabs.reopenClosed() ?? '';
    expect(tabs.get(again)?.url).toBe('https://b.example/');
    expect(views.histories.has(again)).toBe(false);
  });

  it('forwards navigation and actions and applies view updates', () => {
    const views = new FakeViews();
    const tabs = new TabService(views, 'about:blank');
    const id = tabs.open();
    const listener = vi.fn();
    tabs.onDidChange(listener);
    tabs.navigate(id, 'https://example.com/');
    tabs.run(id, 'reload');
    tabs.update(id, { title: 'Example', loading: false });
    tabs.update(id, { title: 'Example' });
    tabs.update('t999', { title: 'x' });
    expect(views.log.slice(-2)).toEqual([`load ${id} https://example.com/`, `reload ${id}`]);
    expect(tabs.active).toMatchObject({ title: 'Example', loading: false });
    expect(listener).toHaveBeenCalledOnce();
    expect(() => tabs.activate('t999')).toThrow('Unknown tab t999');
  });

  it('moves a tab to another place and keeps the active tab', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    const a = tabs.open('https://a.example/');
    const b = tabs.open('https://b.example/');
    const c = tabs.open('https://c.example/');
    let changes = 0;
    tabs.onDidChange(() => (changes += 1));
    tabs.move(a, 2);
    expect(tabs.all.map((tab) => tab.id)).toEqual([b, c, a]);
    tabs.move(c, 0);
    expect(tabs.all.map((tab) => tab.id)).toEqual([c, b, a]);
    // An index past the end puts the tab last.
    tabs.move(c, 99);
    expect(tabs.all.map((tab) => tab.id)).toEqual([b, a, c]);
    expect(tabs.active?.id).toBe(c);
    expect(changes).toBe(3);
  });

  it('keeps pinned tabs first and opens and moves the other tabs after them', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    const a = tabs.open('https://a.example/');
    const b = tabs.open('https://b.example/');
    const c = tabs.open('https://c.example/');
    const order = (): string[] => tabs.all.map((tab) => tab.id);
    tabs.pin(c, true);
    tabs.pin(b, true);
    expect(order()).toEqual([c, b, a]);
    expect(tabs.all.map((tab) => tab.pinned)).toEqual([true, true, false]);
    // A tab opened from a pinned tab, or moved to the front, stays after the pinned tabs.
    tabs.activate(c);
    const d = tabs.open('https://d.example/');
    expect(order()).toEqual([c, b, d, a]);
    tabs.move(a, 0);
    expect(order()).toEqual([c, b, a, d]);
    // A pinned tab moves among the pinned tabs only.
    tabs.move(c, 3);
    expect(order()).toEqual([b, c, a, d]);
    tabs.pin(b, false);
    expect(order()).toEqual([c, b, a, d]);
    expect(tabs.all[1]?.pinned).toBe(false);
    // A tab can open right after another one, and pinned when restored.
    const e = tabs.open('https://e.example/', { after: a });
    expect(order()).toEqual([c, b, a, e, d]);
    const f = tabs.open('https://f.example/', { pinned: true, activate: false });
    expect(order()).toEqual([c, f, b, a, e, d]);
  });

  it('lines up background tabs of a pinned tab after the pinned tabs, in the order they open', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    const mail = tabs.open('https://mail.example/', { pinned: true });
    const calendar = tabs.open('https://calendar.example/', { pinned: true });
    const other = tabs.open('https://other.example/');
    const order = (): string[] => tabs.all.map((tab) => tab.id);
    expect(order()).toEqual([mail, calendar, other]);
    // A pinned tab that is not the last one opens links in the background.
    tabs.activate(mail);
    const first = tabs.open('https://1.example/', { activate: false });
    const second = tabs.open('https://2.example/', { activate: false });
    const third = tabs.open('https://3.example/', { activate: false });
    expect(order()).toEqual([mail, calendar, first, second, third, other]);
    // The last pinned tab does the same.
    tabs.activate(calendar);
    const fourth = tabs.open('https://4.example/', { activate: false });
    const fifth = tabs.open('https://5.example/', { activate: false });
    expect(order()).toEqual([mail, calendar, fourth, fifth, first, second, third, other]);
    // A tab opened in the foreground from a pinned tab comes right after the pinned tabs.
    tabs.activate(mail);
    const front = tabs.open('https://front.example/');
    expect(order()[2]).toBe(front);
    expect(tabs.active?.id).toBe(front);
  });

  it('tells a session only about the changes that it keeps', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    const id = tabs.open('https://a.example/');
    let kept = 0;
    let all = 0;
    tabs.onDidChangeKept(() => (kept += 1));
    tabs.onDidChange(() => (all += 1));
    tabs.update(id, { blocked: 3 });
    tabs.update(id, { loading: false });
    tabs.update(id, { audible: true });
    expect([kept, all]).toEqual([0, 3]);
    tabs.update(id, { title: 'A' });
    tabs.update(id, { url: 'https://a.example/next' });
    tabs.open('https://b.example/');
    expect(kept).toBe(3);
  });

  it('tells a session whether only the title of a page changed, which it may write later', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    const id = tabs.open('https://a.example/');
    const changes: boolean[] = [];
    tabs.onDidChangeKept(({ titleOnly }) => changes.push(titleOnly));
    tabs.update(id, { title: '(1) A' });
    tabs.update(id, { title: '(1) A', loading: true });
    tabs.update(id, { title: '(2) A', loading: false });
    tabs.update(id, { url: 'https://a.example/next', title: 'Next' });
    tabs.update(id, { pinned: true, title: 'Pinned' });
    tabs.open('https://b.example/');
    tabs.close(id);
    expect(changes).toEqual([true, true, false, false, false, false]);
  });

  it('opens a tab with its back and forward history, also one that loads when it shows', () => {
    const views = new FakeViews();
    const tabs = new TabService(views, 'about:blank');
    const history: TabHistory = {
      views: [
        { entries: [{ url: 'app://newtab/', title: 'New tab' }], index: 0 },
        {
          entries: [
            { url: 'https://a.example/', title: 'A' },
            { url: 'https://b.example/', title: 'B' },
          ],
          index: 0,
        },
      ],
      view: 1,
    };
    const restored = tabs.open('https://a.example/', { lazy: true, activate: false, history });
    const plain = tabs.open('https://c.example/', { lazy: true, activate: false });
    expect(views.log).toEqual([
      `create ${restored} https://a.example/ lazy`,
      `create ${plain} https://c.example/ lazy`,
    ]);
    expect(views.histories.get(restored)).toBe(history);
    expect(views.histories.has(plain)).toBe(false);
    // A tab without a view knows where Back and Forward go from its history alone.
    expect(
      tabs.all.map(({ canGoBack, canGoForward, loading }) => [canGoBack, canGoForward, loading]),
    ).toEqual([
      [true, true, false],
      [false, false, false],
    ]);
    // A tab that loads only when it shows counts as a tab that sleeps until then.
    const awake = tabs.open('https://d.example/', { activate: false, history });
    expect(
      Object.fromEntries(tabs.all.map((tab) => [tab.id, [tab.sleeping, tab.loading]])),
    ).toEqual({ [restored]: [true, false], [plain]: [true, false], [awake]: [false, true] });
  });

  it('puts a tab to sleep that the window does not show, by the views, and no other', () => {
    const views = new FakeViews();
    const tabs = new TabService(views, 'about:blank');
    const background = tabs.open('https://a.example/', { activate: false });
    const active = tabs.open('https://b.example/');
    views.log.length = 0;
    expect(tabs.sleep(active)).toBe(false);
    expect(tabs.sleep('t999', 'auto')).toBe(false);
    expect(views.log).toEqual([]);
    expect(tabs.sleep(background)).toBe(true);
    expect(tabs.sleep(background, 'auto')).toBe(true);
    // A page that is busy stays awake, as the views tell.
    views.sleeps = false;
    expect(tabs.sleep(background)).toBe(false);
    expect(views.log).toEqual([
      `sleep ${background} manual`,
      `sleep ${background} auto`,
      `sleep ${background} manual`,
    ]);
  });

  it('tells a session when a tab goes to sleep or wakes, which changes the history it keeps', () => {
    const tabs = new TabService(new FakeViews(), 'about:blank');
    const id = tabs.open('https://a.example/', { activate: false });
    tabs.open('https://b.example/');
    const changes: boolean[] = [];
    tabs.onDidChangeKept(({ titleOnly }) => changes.push(titleOnly));
    tabs.update(id, { sleeping: true, loading: false });
    tabs.update(id, { sleeping: true });
    tabs.update(id, { sleeping: false, loading: true });
    expect(changes).toEqual([false, false]);
    expect(tabs.all.find((tab) => tab.id === id)?.sleeping).toBe(false);
  });

  it('destroys every view on dispose', () => {
    const views = new FakeViews();
    const tabs = new TabService(views, 'about:blank');
    const a = tabs.open();
    const b = tabs.open();
    tabs.dispose();
    expect(views.log.filter((l) => l.startsWith('destroy'))).toEqual([
      `destroy ${a}`,
      `destroy ${b}`,
    ]);
  });
});
