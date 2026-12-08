import { describe, expect, it } from 'vitest';
import { engineForSearchUrl, searchEngines } from '../../shared/search-engines.ts';
import { ViewHistory, type ViewSnapshot } from '../tabs/view-history.ts';

const view = (...urls: string[]): ViewSnapshot => ({
  entries: urls.map((url) => ({ url, title: url })),
  index: urls.length - 1,
});

describe('ViewHistory', () => {
  it('steps back and forward across views', () => {
    const history = new ViewHistory();
    expect([history.canGoBack, history.canGoForward]).toEqual([false, false]);
    expect(history.goBack(view('app://newtab/'))).toBeUndefined();
    expect(history.canGoForward).toBe(false);
    history.leave(view('app://newtab/'));
    expect(history.canGoBack).toBe(true);
    const web = view('https://a.example/', 'https://b.example/');
    expect(history.goBack(web)).toEqual(view('app://newtab/'));
    expect([history.canGoBack, history.canGoForward]).toEqual([false, true]);
    expect(history.goForward(view('app://newtab/'))).toEqual(web);
    expect([history.canGoBack, history.canGoForward]).toEqual([true, false]);
    expect(history.goForward(web)).toBeUndefined();
  });

  it('drops later views when the tab leaves for a new page, and keeps at most 50', () => {
    const history = new ViewHistory();
    history.leave(view('app://newtab/'));
    history.goBack(view('https://a.example/'));
    history.leave(view('app://newtab/'));
    expect(history.canGoForward).toBe(false);
    for (let i = 0; i < 60; i += 1) history.leave(view(`https://${i}.example/`));
    let steps = 0;
    while (history.goBack(view('https://now.example/')) !== undefined) steps += 1;
    expect(steps).toBe(50);
  });
});

describe('the history of a tab', () => {
  it('gives the views of a tab from the oldest on, and takes them back in the same order', () => {
    const history = new ViewHistory();
    history.leave(view('app://newtab/'));
    history.leave(view('app://history/'));
    const web = view('https://a.example/', 'https://b.example/');
    history.leave(web);
    // Back twice: the web view and the history page come after the new tab page.
    expect(history.goBack(view('https://c.example/'))).toEqual(web);
    expect(history.goBack(web)).toEqual(view('app://history/'));
    const tab = history.toTabHistory(view('app://history/'));
    expect(tab).toEqual({
      views: [view('app://newtab/'), view('app://history/'), web, view('https://c.example/')],
      view: 1,
    });
    const { views, current } = ViewHistory.fromTabHistory(tab);
    expect(current).toEqual(view('app://history/'));
    expect([views.canGoBack, views.canGoForward]).toEqual([true, true]);
    expect(views.toTabHistory(current)).toEqual(tab);
    expect(views.goForward(current)).toEqual(web);
    expect(views.goBack(web)).toEqual(view('app://history/'));
    expect(views.goBack(view('app://history/'))).toEqual(view('app://newtab/'));
  });

  it('keeps at most 50 earlier views of a history that comes back', () => {
    const views = Array.from({ length: 60 }, (_, at) => view(`https://${at}.example/`));
    const { views: kept, current } = ViewHistory.fromTabHistory({ views, view: 59 });
    expect(current).toEqual(view('https://59.example/'));
    expect(kept.toTabHistory(current).views).toEqual(views.slice(9));
  });

  it('forgets the earlier and the later views when it is cleared', () => {
    const history = new ViewHistory();
    history.leave(view('app://newtab/'));
    history.leave(view('https://a.example/'));
    history.goBack(view('https://b.example/'));
    expect([history.canGoBack, history.canGoForward]).toEqual([true, true]);
    history.clear();
    expect([history.canGoBack, history.canGoForward]).toEqual([false, false]);
    expect(history.toTabHistory(view('https://c.example/'))).toEqual({
      views: [view('https://c.example/')],
      view: 0,
    });
  });
});

describe('search engines', () => {
  it('offers plain https search URLs with one query placeholder', () => {
    expect(searchEngines.map((engine) => engine.id)).toEqual([
      'duckduckgo',
      'google',
      'bing',
      'startpage',
      'ecosia',
      'brave',
      'qwant',
    ]);
    for (const engine of searchEngines) {
      expect(engine.searchUrl).toMatch(/^https:\/\/[^\s%]+=%s$/);
    }
  });

  it('finds the engine of a search URL', () => {
    expect(engineForSearchUrl('https://duckduckgo.com/?q=%s')?.name).toBe('DuckDuckGo');
    expect(engineForSearchUrl('https://search.example/?q=%s')).toBeUndefined();
  });
});

describe('content blocker sites', () => {
  it('names http and https sites by host and tells where blocking works', async () => {
    const { blockingFor, siteOf } = await import('../blocker/blocking.ts');
    const { toggleSite } = await import('../blocker/allowed-sites.ts');
    expect(siteOf('https://News.Example:8443/a?b')).toBe('news.example');
    expect(siteOf('app://settings/')).toBeUndefined();
    expect(siteOf('not a url')).toBeUndefined();
    expect(blockingFor('https://news.example/', true, [])).toBe('on');
    expect(blockingFor('https://news.example/', true, ['news.example'])).toBe('off');
    expect(blockingFor('https://news.example/', false, [])).toBe('off');
    expect(blockingFor('app://newtab/', true, [])).toBe('none');
    expect(toggleSite(['b.example'], 'a.example')).toEqual(['a.example', 'b.example']);
    expect(toggleSite(['a.example', 'b.example'], 'a.example')).toEqual(['b.example']);
    // An exception covers the registrable domain, so every subdomain of it.
    expect(toggleSite([], 'www.news.example', 'news.example')).toEqual(['news.example']);
    expect(blockingFor('https://cdn.news.example/', true, ['news.example'])).toBe('off');
    expect(blockingFor('https://othernews.example/', true, ['news.example'])).toBe('on');
    expect(toggleSite(['news.example'], 'www.news.example', 'news.example')).toEqual([]);
    // Switching it back on removes every entry that covers the host, not only the first.
    expect(
      toggleSite(['news.example', 'www.news.example'], 'www.news.example', 'news.example'),
    ).toEqual([]);
    // A domain that does not cover the host, as for IPv6 addresses, is not what is saved.
    expect(toggleSite([], '[::1]', '::1')).toEqual(['[::1]']);
    expect(toggleSite(['[::1]'], '[::1]', '::1')).toEqual([]);
    expect(toggleSite([], 'www.example.com.', 'example.com')).toEqual(['example.com']);
  });

  it('compares the sites without blocking in any case and with a final dot', async () => {
    const { blockingFor, exceptionFor, siteOf } = await import('../blocker/blocking.ts');
    const { toggleSite } = await import('../blocker/allowed-sites.ts');
    // Entries of the settings file, an import or a policy, and hosts, as they may be written.
    expect(siteOf('https://Example.com./x')).toBe('example.com');
    expect(exceptionFor('example.com', ['Example.COM.'])).toBe('Example.COM.');
    expect(exceptionFor('www.example.com', ['example.com.'])).toBe('example.com.');
    expect(blockingFor('https://WWW.Example.com./x', true, ['EXAMPLE.com'])).toBe('off');
    // An entry of dots alone names no site.
    expect(blockingFor('https://other.example/', true, ['.'])).toBe('on');
    expect(toggleSite(['Example.com.'], 'www.example.com', 'example.com')).toEqual([]);
  });
});
