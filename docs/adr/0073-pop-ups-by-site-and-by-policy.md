# 0073. Pop-ups by site and by policy

## Status

Accepted. Builds on [ADR 0061](0061-pop-up-blocker-and-compact-popups.md).

## Date

2026-12-08

## Context

The pop-up blocker blocks a window that a page opens without a click, and people could allow a site from its chip. Organizations had no say, people had no default for all sites, and the list of allowed sites shared a row with the answers to the questions of sites.

## Decision

- Chrome's policies decide as well: `DefaultPopupsSetting` (1 allows, 2 blocks, the default) is the setting `permissions.popups`, and `PopupsAllowedForUrls` and `PopupsBlockedForUrls` are standalone policies that read Chrome's patterns of sites (`parseSitePattern` in `app/src/domain/policy/site-pattern.ts`), such as `[*.]example.com`, as Chrome reads its lists that end in `ForUrls`, not the filters of `URLBlocklist`, so the lists of Chrome apply unchanged. Entries that are no patterns are logged.
- The order is fixed: the blocked list, the allowed list, the choice of a person for the origin, the default. The blocked list wins over the allowed one where both name an address, so a mistake of an administrator errs on the side of blocking. A list beats a person; the default does not, as in Chrome, so a choice for one site stays valid under a policy default.
- A person's choices stay in `permissions.sites` (`popups`), so the stored data does not change. Private windows keep them in the memory of their session, like the other permissions; the policies apply to them as well.
- A site that a list names shows as managed in the settings, the popover of the chip and site information, and cannot be changed there. `PopupsAllowedForUrls` and `PopupsBlockedForUrls` need no code at the start: they join the policies of the network, which load apart from the start path.
- The settings page gets a row `permissions.popups` for the default and the sites with a choice of their own, and site information shows the row for pop-ups also where they are allowed for all sites.

## Consequences

- A window that a click opens is never blocked, as before; the lists only decide about windows without one.
- The settings page does not list the sites that the lists name; the policy files are the place to read them.
