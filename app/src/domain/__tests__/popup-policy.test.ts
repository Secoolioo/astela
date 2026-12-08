import { describe, expect, it } from 'vitest';
import { popupLists, popupState } from '../permissions/popup-policy.ts';
import { parseSitePattern, patternNames, siteOfAddress } from '../policy/site-pattern.ts';

/** Puts the one international host of the tests into Punycode, as the browser does. */
const punycode = (host: string): string =>
  host === 'bücher.example' ? 'xn--bcher-kva.example' : '';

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

  it('lets the blocked list win when both name a site', () => {
    expect(lists.listed('https://both.example/')).toBe('block');
    expect(lists.listed('https://both.example:8443/')).toBe('allow');
    expect(lists.listed('http://both.example/')).toBe('allow');
  });

  it('ignores entries that are no patterns and decides nothing without lists', () => {
    const ignored = popupLists(['not a pattern', '', 'a.example'], ['https://b.example/path']);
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
    expect(parseSitePattern('https://example.com/')).toEqual({
      scheme: 'https',
      host: 'example.com',
      below: false,
      port: '443',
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
    const texts = ['', 'a b.example', 'https://', 'example.com/path', '[*.]*', 'a.example:70000'];
    expect(texts.map((text) => parseSitePattern(text))).toEqual(texts.map(() => undefined));
  });
});

describe('patternNames', () => {
  it('names a site by its scheme, its host or a host above it, and its port', () => {
    const below = parseSitePattern('[*.]example.com');
    const exact = parseSitePattern('http://example.com');
    if (below === undefined || exact === undefined) throw new Error('no pattern');
    expect(patternNames(below, site('https://a.b.example.com/'))).toBe(true);
    expect(patternNames(below, site('https://example.com:8443/'))).toBe(true);
    expect(patternNames(below, site('https://badexample.com/'))).toBe(false);
    expect(patternNames(exact, site('http://example.com:80/'))).toBe(true);
    expect(patternNames(exact, site('http://example.com:8080/'))).toBe(false);
    expect(patternNames(exact, site('https://example.com/'))).toBe(false);
    expect(patternNames(exact, site('http://www.example.com/'))).toBe(false);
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
});
