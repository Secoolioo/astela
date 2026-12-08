import * as v from 'valibot';
import { definePolicy } from '../policy/policy.ts';
import {
  parseSitePattern,
  patternNames,
  siteOfAddress,
  type SitePattern,
} from '../policy/site-pattern.ts';
import type { HostForm } from '../policy/url-filter.ts';
import type { PermissionDecision } from './site-permissions.ts';

// The lists take the patterns of sites of Chrome (`site-pattern.ts`), such as `example.com`,
// `[*.]example.com` and `https://example.com:8443`. An entry that is no pattern does not spoil
// the others.

const filterList = v.array(v.string());

/** `PopupsAllowedForUrls`: the sites whose pages may open pop-ups without a click. */
export const PopupsAllowedForUrls = definePolicy({
  name: 'PopupsAllowedForUrls',
  schema: filterList,
});

/** `PopupsBlockedForUrls`: the sites whose pages may open pop-ups only after a click. */
export const PopupsBlockedForUrls = definePolicy({
  name: 'PopupsBlockedForUrls',
  schema: filterList,
});

/** The policies that decide about pop-ups by address; the default is a setting. */
export const popupPolicies = [PopupsAllowedForUrls, PopupsBlockedForUrls] as const;

/** What the lists of the policies say about the address of a page. */
export interface PopupLists {
  /**
   * What the lists decide for a page: `block` when the blocked list names its address, even if
   * the allowed list does as well, `allow` when only the allowed list does, or `undefined`.
   * @param url - The address of the page.
   */
  listed(url: string): PermissionDecision | undefined;
  /** The entries of the lists that are no patterns of sites, which do not count. */
  readonly ignored: readonly IgnoredPatterns[];
}

/** Entries of a list that are no patterns of sites. */
export interface IgnoredPatterns {
  readonly policy: 'PopupsAllowedForUrls' | 'PopupsBlockedForUrls';
  /** The places of the entries in the list, from 1. */
  readonly positions: readonly number[];
  readonly reason: 'not a pattern';
}

/**
 * Reads the lists of `PopupsBlockedForUrls` and `PopupsAllowedForUrls`.
 * @param blocked - The patterns of the sites that may not open pop-ups without a click.
 * @param allowed - The patterns of the sites that may.
 * @param hostForm - Turns the hosts of the patterns into the form of the hosts of addresses.
 */
export function popupLists(
  blocked: readonly string[],
  allowed: readonly string[],
  hostForm?: HostForm,
): PopupLists {
  const ignored: IgnoredPatterns[] = [];
  const read = (list: readonly string[], policy: IgnoredPatterns['policy']): SitePattern[] => {
    const patterns: SitePattern[] = [];
    const positions: number[] = [];
    for (const [index, text] of list.entries()) {
      const pattern = parseSitePattern(text, hostForm);
      if (pattern === undefined) positions.push(index + 1);
      else patterns.push(pattern);
    }
    if (positions.length > 0) ignored.push({ policy, positions, reason: 'not a pattern' });
    return patterns;
  };
  const blocks = read(blocked, 'PopupsBlockedForUrls');
  const allows = read(allowed, 'PopupsAllowedForUrls');
  return {
    listed: (url) => {
      const site = siteOfAddress(url);
      if (site === undefined) return undefined;
      if (blocks.some((pattern) => patternNames(pattern, site))) return 'block';
      return allows.some((pattern) => patternNames(pattern, site)) ? 'allow' : undefined;
    },
    ignored,
  };
}

/** Where the decision about the pop-ups of a site comes from. */
export type PopupSource = 'policy' | 'site' | 'default';

/** Whether a site may open pop-ups without a click, and who decided. */
export interface PopupState {
  readonly allowed: boolean;
  /**
   * `policy` for a site that a list of the organization names, which people cannot change,
   * `site` for the choice of a person, and `default` for the default for all sites.
   */
  readonly source: PopupSource;
}

/**
 * Decides whether the pages of a site may open pop-ups without a click. The lists of the
 * organization come first, a person's choice for the site next, and the default of all sites,
 * which a policy or a person set, last.
 * @param listed - What the lists of the policies say about the site.
 * @param person - What a person decided for the site, if anything.
 * @param fallback - The default for all sites.
 */
export function popupState(
  listed: PermissionDecision | undefined,
  person: PermissionDecision | undefined,
  fallback: PermissionDecision,
): PopupState {
  if (listed !== undefined) return { allowed: listed === 'allow', source: 'policy' };
  if (person !== undefined) return { allowed: person === 'allow', source: 'site' };
  return { allowed: fallback === 'allow', source: 'default' };
}
