import * as v from 'valibot';
import { definePolicy } from '../policy/policy.ts';
import {
  parseSitePattern,
  patternNames,
  patternPrecedes,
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
   * What the lists decide for a page: `block` or `allow` by the list whose pattern for its site
   * comes first in Chrome's order of patterns, the blocked list where both hold the same
   * pattern, or `undefined` when neither names the site.
   * @param url - The address of the page.
   */
  listed(url: string): PermissionDecision | undefined;
  /** The entries of the lists that are no patterns of sites, which do not count. */
  readonly ignored: readonly IgnoredPatterns[];
}

/** A pattern of a list, and what the list decides for the sites that it names. */
interface ListedPattern {
  readonly pattern: SitePattern;
  readonly decision: PermissionDecision;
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
  const rules = [
    ...read(blocked, 'PopupsBlockedForUrls').map((pattern): ListedPattern => ({
      pattern,
      decision: 'block',
    })),
    ...read(allowed, 'PopupsAllowedForUrls').map((pattern): ListedPattern => ({
      pattern,
      decision: 'allow',
    })),
  ];
  return {
    listed: (url) => {
      const site = siteOfAddress(url);
      if (site === undefined) return undefined;
      // The most specific pattern that names the site decides, as in Chrome, so that one list
      // can make exceptions of the other. The same pattern in both lists blocks: the blocked
      // list comes first, and only a pattern that comes before it in the order takes its place.
      let best: ListedPattern | undefined;
      for (const rule of rules) {
        if (
          patternNames(rule.pattern, site) &&
          (best === undefined || patternPrecedes(rule.pattern, best.pattern))
        ) {
          best = rule;
        }
      }
      return best?.decision;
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
   * `policy` where the organization decides, by a list that names the site or by a default
   * for all sites that a mandatory policy sets, which people cannot change, `site` for the
   * choice of a person, and `default` for the default for all sites.
   */
  readonly source: PopupSource;
}

/**
 * Decides whether the pages of a site may open pop-ups without a click. The lists of the
 * organization come first. A default for all sites that a mandatory policy sets comes next, as
 * in Chrome, where it beats the choices of people for sites. Then comes a person's choice for
 * the site, and the default for all sites, which a recommended policy or a person set, last.
 * @param listed - What the lists of the policies say about the site.
 * @param person - What a person decided for the site, if anything.
 * @param fallback - The default for all sites.
 * @param mandatory - Whether a mandatory policy sets the default.
 */
export function popupState(
  listed: PermissionDecision | undefined,
  person: PermissionDecision | undefined,
  fallback: PermissionDecision,
  mandatory = false,
): PopupState {
  if (listed !== undefined) return { allowed: listed === 'allow', source: 'policy' };
  if (mandatory) return { allowed: fallback === 'allow', source: 'policy' };
  if (person !== undefined) return { allowed: person === 'allow', source: 'site' };
  return { allowed: fallback === 'allow', source: 'default' };
}
