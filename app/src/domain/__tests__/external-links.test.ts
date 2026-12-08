import { describe, expect, it } from 'vitest';
import {
  externalLinkAddress,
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
    expect(externalLinkKind('tel:123\u007f')).toBeUndefined();
    expect(externalLinkKind('tel:123\ud800')).toBeUndefined();
    expect(externalLinkKind(`mailto:${'a'.repeat(maxExternalLinkLength)}`)).toBeUndefined();
  });

  it('offers an address with spaces, as Chromium reports a phone number with them', () => {
    expect(externalLinkKind('tel:+49 30 123456')).toBe('phone');
    expect(externalLinkKind('sms:+49 30 123456')).toBe('message');
    expect(externalLinkKind('ms-word:ofe|u|https://example.com/a b.docx')).toBe('other');
  });
});

describe('externalLinkAddress', () => {
  it('escapes a space as Chrome does before it hands the address to the system', () => {
    expect(externalLinkAddress('tel:+49 30 123456')).toBe('tel:+49%2030%20123456');
    expect(externalLinkAddress('ms-word:ofe|u|https://example.com/a b.docx')).toBe(
      'ms-word:ofe%7Cu%7Chttps://example.com/a%20b.docx',
    );
  });

  it('escapes quotes and the other characters that a command could read apart', () => {
    expect(externalLinkAddress('tel:1"2<3>4\\5^6`7{8|9}0')).toBe(
      'tel:1%222%3C3%3E4%5C5%5E6%607%7B8%7C9%7D0',
    );
    expect(externalLinkAddress('mailto:j\u00fcrgen@example.com')).toBe(
      'mailto:j%C3%BCrgen@example.com',
    );
    expect(externalLinkAddress('mailto:a@example.com?subject=\u{1F600}')).toBe(
      'mailto:a@example.com?subject=%F0%9F%98%80',
    );
  });

  it('keeps what an address needs, and escapes that are there already', () => {
    const address = "mailto:a.b-c_d~e@example.com?subject=Hi%20there&body=!$'()*+,;=:@/?#[]";
    expect(externalLinkAddress(address)).toBe(address);
    expect(externalLinkAddress('webcal://example.com/calendar.ics')).toBe(
      'webcal://example.com/calendar.ics',
    );
    // A % that starts no escape is one itself.
    expect(externalLinkAddress('tel:100%')).toBe('tel:100%25');
    expect(externalLinkAddress('tel:%4g%41')).toBe('tel:%254g%41');
  });

  it('offers nothing that the kinds of links leave out, or that is too long escaped', () => {
    expect(externalLinkAddress('javascript:alert(1)')).toBeUndefined();
    expect(externalLinkAddress('mailto:a@example.com\nbcc:b@example.com')).toBeUndefined();
    const spaced = `tel:${' '.repeat(maxExternalLinkLength / 2)}`;
    expect(externalLinkKind(spaced)).toBe('phone');
    expect(externalLinkAddress(spaced)).toBeUndefined();
  });
});

describe('externalLinkSite', () => {
  it('names the host of a page or of an origin, with a port that is not the usual one', () => {
    expect(externalLinkSite('https://Example.com/path?x=1')).toBe('example.com');
    expect(externalLinkSite('https://example.com:443/')).toBe('example.com');
    expect(externalLinkSite('http://localhost:8080/page')).toBe('localhost:8080');
    expect(externalLinkSite('https://widgets.example')).toBe('widgets.example');
    expect(externalLinkSite('http://127.0.0.1:8080')).toBe('127.0.0.1:8080');
  });

  it('names no site for a page or a frame that is no web page', () => {
    expect(externalLinkSite('about:blank')).toBeUndefined();
    expect(externalLinkSite('about:srcdoc')).toBeUndefined();
    expect(externalLinkSite('app://settings/')).toBeUndefined();
    expect(externalLinkSite('file:///tmp/a.html')).toBeUndefined();
    expect(externalLinkSite('')).toBeUndefined();
    // The origin of a sandboxed frame.
    expect(externalLinkSite('null')).toBeUndefined();
  });
});
