import { describe, expect, it } from 'vitest';
import { popupLists, popupState } from '../permissions/popup-policy.ts';
import { parseSitePattern, patternNames, siteOfAddress } from '../policy/site-pattern.ts';

/** Puts the one international host of the tests into Punycode, as the browser does. */
const punycode = (host: string): string =>
  host === 'bücher.example' ? 'xn--bcher-kva.example' : '';

/** Writes the one short IPv4 address of the tests as addresses have it, as the browser does. */
const ipv4Form = (host: string): string => (host === '127.1' ? '127.0.0.1' : host);

/** The site of an address, or none. */
const site = (url: string) => siteOfAddress(url) ?? { scheme: '', host: '', port: undefined };

describe('popupLists', () => {
  const lists = popupLists(
    ['[*.]ads.example.com', 'https://both.example'],
    ['news.example', 'both.example', 'http://*:8080'],
  );

  it("decides by the list that names the site, in Chrome's patterns of sites", () => {
    expect(lists.listed('https://ads.example.com/page')).toBe('block');
    expect(lists.listed('https://www.ads.example.com/')).toBe('block');
    expect(lists.listed('https://news.example/a?b=1')).toBe('allow');
    expect(lists.listed('https://www.news.example/')).toBeUndefined();
    expect(lists.listed('http://other.example:8080/')).toBe('allow');
    expect(lists.listed('https://other.example/')).toBeUndefined();
    expect(lists.listed('https://example.com/')).toBeUndefined();
  });

  it('lets the pattern with the scheme win on every port when both lists name a site', () => {
    expect(lists.listed('https://both.example/')).toBe('block');
    // A scheme without a port names every port, as in Chrome, not only the default one.
    expect(lists.listed('https://both.example:8443/')).toBe('block');
    expect(lists.listed('http://both.example/')).toBe('allow');
  });

  it('lets the most specific pattern decide where both lists name a site, as Chrome does', () => {
    // A host alone decides before the hosts below another one.
    const exception = popupLists(['[*.]example.com'], ['https://sso.example.com']);
    expect(exception.listed('https://sso.example.com/sign-in')).toBe('allow');
    expect(exception.listed('http://sso.example.com/')).toBe('block');
    expect(exception.listed('https://www.example.com/')).toBe('block');
    // A longer host decides before a shorter one, and every site, `*`, decides last.
    const deeper = 'https://b.a.example.com/';
    expect(popupLists(['[*.]example.com'], ['[*.]a.example.com']).listed(deeper)).toBe('allow');
    expect(popupLists(['[*.]a.example.com'], ['[*.]example.com']).listed(deeper)).toBe('block');
    expect(popupLists(['*'], ['news.example']).listed('https://news.example/')).toBe('allow');
    expect(popupLists(['*'], ['news.example']).listed('https://other.example/')).toBe('block');
    // The host counts before the port, and the port before the scheme.
    const port = 'https://example.com:8443/';
    expect(popupLists(['[*.]example.com:8443'], ['example.com']).listed(port)).toBe('allow');
    expect(popupLists(['https://example.com:*'], ['example.com:8443']).listed(port)).toBe('allow');
    expect(popupLists(['example.com'], ['https://example.com:*']).listed(port)).toBe('allow');
  });

  it('lets a scheme without a port name every port, so an exception holds on any port, as Chrome does', () => {
    const exception = popupLists(['[*.]example.com'], ['https://sso.example.com']);
    expect(exception.listed('https://sso.example.com:8443/sign-in')).toBe('allow');
    const portal = popupLists([], ['https://portal.example.org']);
    expect(portal.listed('https://portal.example.org:8443/')).toBe('allow');
  });

  it('lets a pattern with the port decide before a scheme without a port, as Chrome does', () => {
    const page = 'https://example.com/';
    expect(popupLists(['https://example.com'], ['example.com:443']).listed(page)).toBe('allow');
    expect(popupLists(['example.com:443'], ['https://example.com']).listed(page)).toBe('block');
  });

  it('lets the blocked list win where both lists hold the same pattern', () => {
    expect(popupLists(['example.com'], ['Example.COM']).listed('https://example.com/')).toBe(
      'block',
    );
    expect(popupLists(['*://example.com:*'], ['example.com']).listed('http://example.com/')).toBe(
      'block',
    );
    expect(
      popupLists(['[*.]example.com'], ['[*.]example.com']).listed('https://a.example.com/'),
    ).toBe('block');
  });

  it('names a host with a final dot as the host without it, as Chrome does', () => {
    const dotted = popupLists(['[*.]ads.example.com'], ['news.example.']);
    expect(dotted.listed('https://ads.example.com./')).toBe('block');
    expect(dotted.listed('https://www.ads.example.com../page')).toBe('block');
    expect(dotted.listed('https://news.example/')).toBe('allow');
    expect(dotted.ignored).toEqual([]);
  });

  it('ignores and reports hosts with a * or a leading dot, which Chrome refuses as well', () => {
    const wrong = popupLists(
      ['*.example.com', 'https://*.example.com', '.example.com'],
      ['ex*ample.org', 'example.org'],
    );
    expect(wrong.ignored).toEqual([
      { policy: 'PopupsBlockedForUrls', positions: [1, 2, 3], reason: 'not a pattern' },
      { policy: 'PopupsAllowedForUrls', positions: [1], reason: 'not a pattern' },
    ]);
    expect(wrong.listed('https://a.example.com/')).toBeUndefined();
    expect(wrong.listed('https://example.org/')).toBe('allow');
  });

  it('lets an entry with a path name its site in both lists, as Chrome ignores the path', () => {
    const paths = popupLists(
      ['https://ads.example.com/promo'],
      ['https://portal.example.org/app/', 'news.example/*'],
    );
    expect(paths.listed('https://ads.example.com/')).toBe('block');
    expect(paths.listed('https://portal.example.org/')).toBe('allow');
    expect(paths.listed('https://portal.example.org:8443/other')).toBe('allow');
    expect(paths.listed('http://news.example/a')).toBe('allow');
    expect(paths.ignored).toEqual([]);
  });

  it('ignores entries that are no patterns and decides nothing without lists', () => {
    const ignored = popupLists(['not a pattern', '', 'a.example'], ['b.example?path']);
    expect(ignored.listed('https://a.example/')).toBe('block');
    expect(ignored.listed('https://b.example/path')).toBeUndefined();
    expect(ignored.ignored).toEqual([
      { policy: 'PopupsBlockedForUrls', positions: [1, 2], reason: 'not a pattern' },
      { policy: 'PopupsAllowedForUrls', positions: [1], reason: 'not a pattern' },
    ]);
    expect(popupLists([], []).listed('https://a.example/')).toBeUndefined();
    expect(popupLists([], []).ignored).toEqual([]);
  });
});

describe('parseSitePattern', () => {
  it('reads the scheme, the host, the hosts below it and the port, as Chrome does', () => {
    expect(parseSitePattern('[*.]Example.COM')).toEqual({
      scheme: undefined,
      host: 'example.com',
      below: true,
      port: undefined,
    });
    // A scheme without a port names every port, as in Chrome.
    expect(parseSitePattern('https://example.com/')).toEqual({
      scheme: 'https',
      host: 'example.com',
      below: false,
      port: undefined,
    });
    expect(parseSitePattern('*://bücher.example:*', punycode)).toEqual({
      scheme: undefined,
      host: 'xn--bcher-kva.example',
      below: false,
      port: undefined,
    });
    expect(parseSitePattern('[::1]:8080')).toEqual({
      scheme: undefined,
      host: '[::1]',
      below: false,
      port: '8080',
    });
    expect(parseSitePattern('*')).toEqual({
      scheme: undefined,
      host: undefined,
      below: false,
      port: undefined,
    });
  });

  it('refuses text that is no pattern', () => {
    // A query without a `/` before it stays in the host, as in Chrome.
    const texts = ['', 'a b.example', 'https://', 'example.com?path', '[*.]*', 'a.example:70000'];
    expect(texts.map((text) => parseSitePattern(text))).toEqual(texts.map(() => undefined));
  });

  it('reads a pattern with a path as the pattern without it, as Chrome does', () => {
    const portal = { scheme: 'https', host: 'portal.example.org', below: false, port: undefined };
    expect(parseSitePattern('https://portal.example.org/app/')).toEqual(portal);
    expect(parseSitePattern('https://portal.example.org/*')).toEqual(portal);
    expect(parseSitePattern('example.com/*')).toEqual({
      scheme: undefined,
      host: 'example.com',
      below: false,
      port: undefined,
    });
    expect(parseSitePattern('[*.]example.com:8443/a:b?c#d')).toEqual({
      scheme: undefined,
      host: 'example.com',
      below: true,
      port: '8443',
    });
  });

  it('refuses what Chrome refuses: [*.] before an IP address, a port with a leading zero, a host of files', () => {
    const texts = [
      '[*.]10.20.30.40',
      '[*.][::1]',
      'https://app.example.com:08443',
      'file://server',
      'file://server/share/page.html',
      // Chrome takes all before the first `://` as the scheme, also in a path.
      'example.com/go?to=https://other.example',
    ];
    expect(texts.map((text) => parseSitePattern(text))).toEqual(texts.map(() => undefined));
    // The browser writes an IP address as addresses have it before it looks for one.
    expect(parseSitePattern('[*.]127.1', ipv4Form)).toBeUndefined();
    // An IP address alone and the port 0 still count.
    expect(parseSitePattern('10.20.30.40')?.host).toBe('10.20.30.40');
    expect(parseSitePattern('127.1', ipv4Form)?.host).toBe('127.0.0.1');
    expect(parseSitePattern('example.com:0')?.port).toBe('0');
  });

  it('reads a host with a final dot as the host without it, and refuses a * or a leading dot', () => {
    expect(parseSitePattern('[*.]Example.COM.')).toEqual({
      scheme: undefined,
      host: 'example.com',
      below: true,
      port: undefined,
    });
    const texts = [
      '*.example.com',
      'https://*.example.com:443',
      '.example.com',
      '[*.].example.com',
    ];
    expect(texts.map((text) => parseSitePattern(text))).toEqual(texts.map(() => undefined));
  });
});

describe('siteOfAddress', () => {
  it('reads the host of an address without its final dots, as Chrome compares it', () => {
    expect(siteOfAddress('https://Ads.Example.com./page')).toEqual({
      scheme: 'https',
      host: 'ads.example.com',
      port: '443',
    });
    expect(siteOfAddress('http://ads.example.com..:8080/')?.host).toBe('ads.example.com');
  });
});

describe('patternNames', () => {
  it('names a site by its scheme, its host or a host above it, and its port', () => {
    const below = parseSitePattern('[*.]example.com');
    const exact = parseSitePattern('http://example.com');
    const port = parseSitePattern('example.com:8080');
    if (below === undefined || exact === undefined || port === undefined) {
      throw new Error('no pattern');
    }
    expect(patternNames(below, site('https://a.b.example.com/'))).toBe(true);
    expect(patternNames(below, site('https://example.com:8443/'))).toBe(true);
    expect(patternNames(below, site('https://badexample.com/'))).toBe(false);
    expect(patternNames(exact, site('http://example.com:80/'))).toBe(true);
    expect(patternNames(exact, site('http://example.com:8080/'))).toBe(true);
    expect(patternNames(exact, site('https://example.com/'))).toBe(false);
    expect(patternNames(exact, site('http://www.example.com/'))).toBe(false);
    expect(patternNames(port, site('https://example.com:8080/'))).toBe(true);
    expect(patternNames(port, site('http://example.com/'))).toBe(false);
  });

  it('names an address without a port, such as that of a file, only by a pattern for any port', () => {
    const any = parseSitePattern('*');
    const host = parseSitePattern('server');
    const port = parseSitePattern('*:80');
    if (any === undefined || host === undefined || port === undefined) {
      throw new Error('no pattern');
    }
    const file = site('file:///home/page.html');
    expect(file).toEqual({ scheme: 'file', host: '', port: undefined });
    expect(patternNames(any, file)).toBe(true);
    expect(patternNames(port, file)).toBe(false);
    expect(patternNames(host, site('file://server/share/page.html'))).toBe(true);
    expect(patternNames(host, file)).toBe(false);
  });
});

describe('popupState', () => {
  it('follows the default for a site that nobody decided about', () => {
    expect(popupState(undefined, undefined, 'block')).toEqual({
      allowed: false,
      source: 'default',
    });
    expect(popupState(undefined, undefined, 'allow')).toEqual({ allowed: true, source: 'default' });
  });

  it('lets the choice of a person for a site beat the default, both ways', () => {
    expect(popupState(undefined, 'allow', 'block')).toEqual({ allowed: true, source: 'site' });
    expect(popupState(undefined, 'block', 'allow')).toEqual({ allowed: false, source: 'site' });
  });

  it('lets the lists of the organization beat the choice of a person and the default', () => {
    expect(popupState('block', 'allow', 'allow')).toEqual({ allowed: false, source: 'policy' });
    expect(popupState('allow', 'block', 'block')).toEqual({ allowed: true, source: 'policy' });
  });

  it('lets a default that a mandatory policy sets beat the choice of a person, as Chrome does', () => {
    expect(popupState(undefined, 'allow', 'block', true)).toEqual({
      allowed: false,
      source: 'policy',
    });
    expect(popupState(undefined, 'block', 'allow', true)).toEqual({
      allowed: true,
      source: 'policy',
    });
    expect(popupState(undefined, undefined, 'block', true)).toEqual({
      allowed: false,
      source: 'policy',
    });
    // The lists still come first, and a default that is only recommended does not beat people.
    expect(popupState('allow', undefined, 'block', true)).toEqual({
      allowed: true,
      source: 'policy',
    });
    expect(popupState(undefined, 'allow', 'block', false)).toEqual({
      allowed: true,
      source: 'site',
    });
  });
});
