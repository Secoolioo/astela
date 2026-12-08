# 0071. Pop-ups by site and by policy

## Status

Accepted. Builds on [ADR 0061](0061-pop-up-blocker-and-compact-popups.md).

## Date

2026-12-08

## Context

The pop-up blocker blocks a window that a page opens without a click, and people could allow a site from its chip. Organizations had no say, people had no default for all sites, and the list of allowed sites shared a row with the answers to the questions of sites.

## Decision

- Chrome's policies decide as well: `DefaultPopupsSetting` (1 allows, 2 blocks, the default) is the setting `permissions.popups`, and `PopupsAllowedForUrls` and `PopupsBlockedForUrls` are standalone policies that read Chrome's patterns of sites (`parseSitePattern` in `app/src/domain/policy/site-pattern.ts`), such as `[*.]example.com`, as Chrome reads its lists that end in `ForUrls`, not the filters of `URLBlocklist`. A host loses a final dot, in the patterns and in the addresses, as in Chrome. Entries that are no patterns, such as a host with a `*`, are logged.
- The order is fixed: the lists, the default where a mandatory policy sets it, the choice of a person for the origin, the default. Where both lists name a site, the pattern that comes first in Chrome's order decides (`patternPrecedes`): a host alone before `[*.]`, a longer host before a shorter one, then a named port, then a named scheme. So one list can make exceptions to the other, as in Chrome; for the same pattern in both lists, the blocked list wins, as in Chrome. A list beats a person, and so does a mandatory default, as in Chrome, where the default of a policy comes before the exceptions of people. A recommended default is where people start, so their choices for sites count under it.
- A person's choices stay in `permissions.sites` (`popups`), so the stored data does not change. Private windows keep them in the memory of their session, like the other permissions; the policies apply to them as well.
- A site that the organization decides about shows as managed in the popover of the chip and in site information, and cannot be changed there. Under a mandatory default, the settings show the choices of people for sites as managed and read-only, as Chrome makes its exceptions read-only. `PopupsAllowedForUrls` and `PopupsBlockedForUrls` need no code at the start: they join the policies of the network, which load apart from the start path.
- The settings page gets a row `permissions.popups` for the default and the sites with a choice of their own, and site information shows the row for pop-ups also where they are allowed for all sites. Both rows of the settings show parts of `permissions.sites`, so each resets only its own: **Reset** of the pop-ups sets the default back and forgets the choices for sites, and **Reset** of the site permissions forgets the other answers.

## Consequences

- A window that a click opens is never blocked, as before; the lists only decide about windows without one.
- The settings page does not list the sites that the lists name; the policy files are the place to read them. It lists the choice that a person made for such a site as it is, although the list decides; the popover of the chip and site information show what applies.
