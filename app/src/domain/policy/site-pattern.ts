import { canonicalHost, ipv4, type HostForm } from './url-filter.ts';

// Chrome's policies whose names end in `ForUrls`, such as `PopupsAllowedForUrls`, name sites by
// the patterns of its content settings, not by the filters of `URLBlocklist` (`url-filter.ts`):
// `example.com` names that host alone and `[*.]example.com` also every host below it.

/**
 * A pattern of sites, as Chrome reads it: a scheme such as `https://` and a port such as `:8443`
 * narrow the host, `*` stands for any scheme, host or port, and `*` alone names every site. A
 * pattern without a port names every port, also one with a scheme, so `https://example.com`
 * names `https://example.com:8443` too. As in Chrome, a path does not count, so
 * `https://example.com/app/` names `https://example.com`.
 */
export interface SitePattern {
  /** The scheme in lower case, or `undefined` for any. */
  readonly scheme: string | undefined;
  /**
   * The host as addresses write it, in lower case and Punycode and without a final dot, or
   * `undefined` for any.
   */
  readonly host: string | undefined;
  /** Whether the hosts below the host count too, written `[*.]`. */
  readonly below: boolean;
  /** The port, or `undefined` for any. */
  readonly port: string | undefined;
}

/**
 * The site of an address: its scheme, its host without the dots at its end, and its port, also
 * when it is the default.
 */
export interface SiteOfAddress {
  readonly scheme: string;
  readonly host: string;
  /**
   * The port, or `undefined` for an address of a scheme without ports, such as `file:`, which
   * only the patterns for any port name, as in Chrome.
   */
  readonly port: string | undefined;
}

const defaultPorts: Readonly<Partial<Record<string, string>>> = { http: '80', https: '443' };

const lowerCase: HostForm = (host) => host.toLowerCase();

/**
 * An optional scheme, an optional `[*.]`, the host, an optional port and an optional path from a
 * `/` on. The path has no `,`, with which Chrome starts a second pattern.
 */
const patternShape =
  /^(?:([a-z][a-z\d+.-]*|\*):\/\/)?(\[\*\.\])?(\[[\da-f:.]+\]|[^\s/:?#@[\]]+)(?::(\*|\d{1,5}))?(?:\/[^,]*)?$/i;

/** The scheme, the host and the port of an address, as Chromium writes it. */
const addressShape = /^([a-z][a-z\d+.-]*):\/\/(?:[^@/?#]*@)?(\[[^\]/?#]*\]|[^:/?#]*)(?::(\d*))?/i;

/**
 * Reads a pattern of sites, or `undefined` when the text is none, such as `*.example.com` or a
 * pattern of local files.
 * @param text - An entry of a list of a policy.
 * @param hostForm - Turns the host of the pattern into the form of the hosts of addresses.
 */
export function parseSitePattern(
  text: string,
  hostForm: HostForm = lowerCase,
): SitePattern | undefined {
  const trimmed = text.trim();
  const match = patternShape.exec(trimmed);
  if (match === null) return undefined;
  const [, written, below, name = '', port] = match;
  const scheme = written === undefined || written === '*' ? undefined : written.toLowerCase();
  // Chrome reads a pattern of `file:` as the path of a file, which names no site, and takes all
  // before the first `://` as the scheme, so a pattern without one has no `://` in its path.
  if (scheme === 'file' || (written === undefined && trimmed.includes('://'))) return undefined;
  let host: string | undefined;
  if (name !== '*') {
    // As in Chrome, a host loses its final dot, and one with a `*` or a leading dot is none, as
    // is an IP address with `[*.]`, which has no hosts below it.
    host = canonicalHost(name, hostForm);
    if (host === undefined) return undefined;
    if (below !== undefined && (host.startsWith('[') || ipv4.test(host))) return undefined;
  } else if (below !== undefined) return undefined;
  // Chrome compares the port as written with that of an address, which has no leading zero and
  // is at most 65535, so another port names no site.
  if (port !== undefined && port !== '*' && (Number(port) > 65535 || /^0\d/.test(port))) {
    return undefined;
  }
  return {
    scheme,
    host,
    below: below !== undefined,
    // As in Chrome, a missing port is any port, not the default port of the scheme.
    port: port === '*' ? undefined : port,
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
    // Chrome compares the host without its final dots, which name the same host.
    host: host.toLowerCase().replace(/\.+$/, ''),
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

/**
 * Whether a pattern decides before another one for a site that both name, as Chrome orders the
 * patterns of its content settings: by the host first, where a host alone comes before hosts
 * below one, a longer host before a shorter one and any host last, then by the port and then
 * by the scheme, where a named one comes before any. Of two same patterns, neither comes first.
 * @param pattern - The pattern.
 * @param other - The other pattern.
 */
export function patternPrecedes(pattern: SitePattern, other: SitePattern): boolean {
  const hosts = hostRank(pattern) - hostRank(other);
  if (hosts !== 0) return hosts > 0;
  if ((pattern.port === undefined) !== (other.port === undefined)) {
    return pattern.port !== undefined;
  }
  return pattern.scheme !== undefined && other.scheme === undefined;
}

/** How early the host of a pattern decides: a host alone first, any host last. */
function hostRank(pattern: SitePattern): number {
  if (pattern.host === undefined) return -1;
  return pattern.below ? pattern.host.length : Number.MAX_SAFE_INTEGER;
}
