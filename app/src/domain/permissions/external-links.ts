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
 * control or too long. A space is no reason to refuse one, as Chromium keeps the spaces of an
 * address such as `tel:+49 30 1234567`.
 * @param url - The address, as Chromium reports it.
 */
export function externalLinkKind(url: string): ExternalLinkKind | undefined {
  if (url.length > maxExternalLinkLength) return undefined;
  // Characters of control are refused, and so is half of a pair of UTF-16, which no address has.
  // eslint-disable-next-line no-control-regex -- Addresses with characters of control are refused.
  if (/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(url)) return undefined;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined || neverOffered.has(scheme)) return undefined;
  return kindsOfScheme[scheme] ?? 'other';
}

/**
 * The address of a link to another program as the system gets it, and as its question shows it:
 * escaped as Chrome escapes it before it hands it to the system, so that no space, quote or other
 * character can end the address early in the command that starts the program. Letters, digits,
 * the characters that separate the parts of an address, `-_.!~*'()#[]` and a `%` that starts an
 * escape stay; every other character becomes the `%` escapes of its UTF-8, such as `%20` for a
 * space.
 * @param url - The address, as Chromium reports it.
 * @returns The escaped address, or `undefined` for one that {@link externalLinkKind} never offers
 *   or that is too long once escaped.
 */
export function externalLinkAddress(url: string): string | undefined {
  if (externalLinkKind(url) === undefined) return undefined;
  const address = url.replace(
    /%(?![0-9A-Fa-f]{2})|[^A-Za-z0-9;/?:@&=+$,\-_.!~*'()#[\]%]/gu,
    (text) => encodeURIComponent(text),
  );
  return address.length > maxExternalLinkLength ? undefined : address;
}

/**
 * The site that a question names: the host, with its port if it has one, of the frame that
 * follows the link, from its origin. A frame without an address of its own, such as one of
 * `about:blank` or `about:srcdoc`, has the origin of the page that made it.
 * @param origin - The origin of the frame, or an address of the same origin.
 * @returns The site, or `undefined` for a frame that is no web page, such as a sandboxed one
 *   without an origin, which asks nothing.
 */
export function externalLinkSite(origin: string): string | undefined {
  const web = originOf(origin);
  return web === undefined ? undefined : web.slice(web.indexOf('//') + 2).slice(0, 300);
}
