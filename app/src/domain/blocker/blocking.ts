/**
 * Whether the content blocker works on a page: `none` for pages it never touches, and
 * `failed` where it should block but has no usable filter data.
 */
export type Blocking = 'on' | 'off' | 'none' | 'failed';

/**
 * The site of a web page, by host name, as the content blocker's exceptions name it.
 * @param url - The page's address.
 * @returns The host name, or `undefined` for anything but http and https.
 */
export function siteOf(url: string): string | undefined {
  const host = /^https?:\/\/(?:[^@/?#]*@)?(\[[^\]/?#]*\]|[^:/?#]+)/i.exec(url)?.[1];
  return host === undefined ? undefined : siteForm(host);
}

/**
 * A site name in the form in which hosts compare: in lower case and without a final dot, so
 * `Example.COM.` names the same site as `example.com`.
 * @param site - A host name, or an entry of the sites without blocking.
 */
export function siteForm(site: string): string {
  return site.toLowerCase().replace(/\.+$/, '');
}

/**
 * Whether an entry of the sites without blocking covers a host: the host itself or a domain
 * it belongs to, so an entry for `example.com` also covers `www.example.com`. Entries from the
 * settings file, an import or a policy compare in any case and with a final dot.
 * @param site - The entry.
 * @param host - The page's host name.
 */
export function covers(site: string, host: string): boolean {
  const name = siteForm(site);
  const form = siteForm(host);
  return name !== '' && (form === name || form.endsWith(`.${name}`));
}

/**
 * The exception that covers a host: the entry for the host itself or for a domain it
 * belongs to.
 * @param host - The page's host name.
 * @param allowedSites - Sites on which the blocker is off.
 */
export function exceptionFor(host: string, allowedSites: readonly string[]): string | undefined {
  return allowedSites.find((site) => covers(site, host));
}

/**
 * Tells whether the content blocker works on a page.
 * @param url - The page's address.
 * @param enabled - Whether the blocker is on at all.
 * @param allowedSites - Sites on which it is off.
 */
export function blockingFor(
  url: string,
  enabled: boolean,
  allowedSites: readonly string[],
): Blocking {
  const site = siteOf(url);
  if (site === undefined) {
    return 'none';
  }
  return enabled && exceptionFor(site, allowedSites) === undefined ? 'on' : 'off';
}
