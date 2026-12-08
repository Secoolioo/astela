import type { HostForm } from './url-filter.ts';

// Chrome's policies whose names end in `ForUrls`, such as `PopupsAllowedForUrls`, name sites by
// the patterns of its content settings, not by the filters of `URLBlocklist` (`url-filter.ts`):
// `example.com` names that host alone and `[*.]example.com` also every host below it.

/**
 * A pattern of sites, as Chrome reads it: a scheme such as `https://` and a port such as `:8443`
 * narrow the host, `*` stands for any scheme, host or port, and `*` alone names every site. A
 * scheme without a port means the default port of the scheme. A path is not part of it.
 */
export interface SitePattern {
  /** The scheme in lower case, or `undefined` for any. */
  readonly scheme: string | undefined;
  /** The host as addresses write it, in lower case and Punycode, or `undefined` for any. */
  readonly host: string | undefined;
  /** Whether the hosts below the host count too, written `[*.]`. */
  readonly below: boolean;
  /** The port, or `undefined` for any. */
  readonly port: string | undefined;
}

/** The site of an address: its scheme, its host and its port, also when it is the default. */
export interface SiteOfAddress {
  readonly scheme: string;
  readonly host: string;
  readonly port: string | undefined;
}

const defaultPorts: Readonly<Partial<Record<string, string>>> = { http: '80', https: '443' };

const lowerCase: HostForm = (host) => host.toLowerCase();

/** An optional scheme, an optional `[*.]`, the host, an optional port and an optional `/`. */
const patternShape =
  /^(?:([a-z][a-z\d+.-]*|\*):\/\/)?(\[\*\.\])?(\[[\da-f:.]+\]|[^\s/:?#@[\]]+)(?::(\*|\d{1,5}))?\/?$/i;

/** The scheme, the host and the port of an address, as Chromium writes it. */
const addressShape = /^([a-z][a-z\d+.-]*):\/\/(?:[^@/?#]*@)?(\[[^\]/?#]*\]|[^:/?#]*)(?::(\d*))?/i;

/**
 * Reads a pattern of sites, or `undefined` when the text is none, such as one with a path.
 * @param text - An entry of a list of a policy.
 * @param hostForm - Turns the host of the pattern into the form of the hosts of addresses.
 */
export function parseSitePattern(
  text: string,
  hostForm: HostForm = lowerCase,
): SitePattern | undefined {
  const match = patternShape.exec(text.trim());
  if (match === null) return undefined;
  const [, written, below, name = '', port] = match;
  const scheme = written === undefined || written === '*' ? undefined : written.toLowerCase();
  let host: string | undefined;
  if (name !== '*') {
    host = name.startsWith('[') ? name.toLowerCase() : hostForm(name);
    if (host === '') return undefined;
  } else if (below !== undefined) return undefined;
  if (port !== undefined && port !== '*' && Number(port) > 65535) return undefined;
  const defaultPort = scheme === undefined ? undefined : defaultPorts[scheme];
  return {
    scheme,
    host,
    below: below !== undefined,
    port: port === '*' ? undefined : port === undefined ? defaultPort : String(Number(port)),
  };
}

/**
 * The site of an address, or `undefined` when it is no address.
 * @param url - The address of a page.
 */
export function siteOfAddress(url: string): SiteOfAddress | undefined {
  const match = addressShape.exec(url);
  if (match === null) return undefined;
  const [, written = '', host = '', port = ''] = match;
  const scheme = written.toLowerCase();
  return {
    scheme,
    host: host.toLowerCase(),
    port: port === '' ? defaultPorts[scheme] : String(Number(port)),
  };
}

/**
 * Whether a pattern names a site.
 * @param pattern - The pattern.
 * @param site - The site of an address.
 */
export function patternNames(pattern: SitePattern, site: SiteOfAddress): boolean {
  return (
    (pattern.scheme === undefined || pattern.scheme === site.scheme) &&
    (pattern.port === undefined || pattern.port === site.port) &&
    (pattern.host === undefined ||
      site.host === pattern.host ||
      (pattern.below && site.host.endsWith(`.${pattern.host}`)))
  );
}
