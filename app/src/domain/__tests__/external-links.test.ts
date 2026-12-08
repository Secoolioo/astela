import { describe, expect, it } from 'vitest';
import {
  externalLinkKind,
  externalLinkSite,
  maxExternalLinkLength,
} from '../permissions/external-links.ts';

describe('externalLinkKind', () => {
  it('names the kind of program that the common schemes open', () => {
    expect(externalLinkKind('mailto:a@example.com?subject=Hi')).toBe('mail');
    expect(externalLinkKind('MAILTO:a@example.com')).toBe('mail');
    expect(externalLinkKind('tel:+4930123456')).toBe('phone');
    expect(externalLinkKind('sms:+4930123456?body=Hi')).toBe('message');
    expect(externalLinkKind('webcal://example.com/calendar.ics')).toBe('calendar');
  });

  it('offers other schemes that the system may handle as another program', () => {
    expect(externalLinkKind('zoommtg://example.zoom.us/join?confno=1')).toBe('other');
    expect(externalLinkKind('steam://run/220')).toBe('other');
  });

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,<b>x</b>',
    'blob:https://example.com/id',
    'app://settings/',
    'chrome://settings',
    'about:blank',
    'view-source:https://example.com/',
    'devtools://devtools/bundled/inspector.html',
    'https://example.com/',
    'http://example.com/',
    'ms-msdt:/id',
    'search-ms:query=x',
    'shell:startup',
    'hcp://services/search?query=x',
    'ms-appinstaller:?source=https://example.com/app.msix',
    'ms-officecmd:{}',
    'SHELL:Startup',
  ])('never offers %s', (url) => {
    expect(externalLinkKind(url)).toBeUndefined();
  });

  it('refuses text that is no address, with characters of control or too long', () => {
    expect(externalLinkKind('example.com')).toBeUndefined();
    expect(externalLinkKind('')).toBeUndefined();
    expect(externalLinkKind('mailto:a@example.com\nbcc:b@example.com')).toBeUndefined();
    expect(externalLinkKind('mailto:a b@example.com')).toBeUndefined();
    expect(externalLinkKind(`mailto:${'a'.repeat(maxExternalLinkLength)}`)).toBeUndefined();
  });
});

describe('externalLinkSite', () => {
  it('names the host of the top-level page, with a port that is not the usual one', () => {
    expect(externalLinkSite('https://Example.com/path?x=1')).toBe('example.com');
    expect(externalLinkSite('https://example.com:443/')).toBe('example.com');
    expect(externalLinkSite('http://localhost:8080/page')).toBe('localhost:8080');
  });

  it('names no site for a page that is no web page', () => {
    expect(externalLinkSite('about:blank')).toBeUndefined();
    expect(externalLinkSite('about:srcdoc')).toBeUndefined();
    expect(externalLinkSite('app://settings/')).toBeUndefined();
    expect(externalLinkSite('file:///tmp/a.html')).toBeUndefined();
    expect(externalLinkSite('')).toBeUndefined();
  });
});
