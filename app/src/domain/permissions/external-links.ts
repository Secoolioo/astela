import { originOf } from './site-permissions.ts';

/** What kind of program a link to another program opens, which its question names. */
export type ExternalLinkKind = 'mail' | 'phone' | 'message' | 'calendar' | 'other';

/** The longest address that a question shows or that a link may have, in characters. */
export const maxExternalLinkLength = 8192;

/**
 * The schemes that a link to another program never has, as Chromium or the browser handles them
 * itself or they run code or open files of the device: web pages and their sockets, local and
 * generated content, the browser's own pages and the developer tools, the schemes of the
 * system that start a tool of repair or of search instead of a program of the person, those that
 * Chrome refuses too, and installers and shells of Windows. Every other scheme that Chromium
 * hands to the system is offered, after a question.
 */
const neverOffered: ReadonlySet<string> = new Set([
  'javascript',
  'vbscript',
  'file',
  'filesystem',
  'data',
  'blob',
  'app',
  'astela-resource',
  'about',
  'view-source',
  'devtools',
  'chrome',
  'chrome-extension',
  'chrome-untrusted',
  'chrome-search',
  'chrome-error',
  'http',
  'https',
  'ws',
  'wss',
  'ftp',
  'ms-msdt',
  'search-ms',
  'search',
  // Schemes that Chrome never hands to the system either, and installers and shells of Windows
  // that sites have misused to start code.
  'afp',
  'disk',
  'disks',
  'hcp',
  'ie.http',
  'ms-help',
  'nntp',
  'res',
  'shell',
  'vnd.ms.radio',
  'ms-appinstaller',
  'ms-officecmd',
  'ms-cxh',
  'ms-cxh-full',
]);

const kindsOfScheme: Readonly<Record<string, ExternalLinkKind>> = {
  mailto: 'mail',
  tel: 'phone',
  callto: 'phone',
  sms: 'message',
  smsto: 'message',
  mms: 'message',
  webcal: 'calendar',
  webcals: 'calendar',
};

/**
 * What a link to another program asks to open, or `undefined` for an address that is never
 * offered: the schemes that the list above names, addresses without a scheme, with a character of
 * control or too long.
 * @param url - The address, as Chromium reports it.
 */
export function externalLinkKind(url: string): ExternalLinkKind | undefined {
  if (url.length > maxExternalLinkLength) return undefined;
  // eslint-disable-next-line no-control-regex -- Addresses with characters of control are refused.
  if (/[\u0000-\u001f\u007f\s]/.test(url)) return undefined;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined || neverOffered.has(scheme)) return undefined;
  return kindsOfScheme[scheme] ?? 'other';
}

/**
 * The site that a question names: the host, with its port if it has one, of the top-level
 * page, however deep in frames the link was followed, also in one without an origin of its own
 * such as `about:blank` or `about:srcdoc`, which belongs to the page that holds it.
 * @param pageUrl - The address of the top-level page.
 * @returns The site, or `undefined` for a page that is no web page, which asks nothing.
 */
export function externalLinkSite(pageUrl: string): string | undefined {
  const origin = originOf(pageUrl);
  return origin === undefined ? undefined : origin.slice(origin.indexOf('//') + 2).slice(0, 300);
}
