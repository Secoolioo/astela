# 0068. Feedback at once, and a search that names the setting

## Status

Accepted. Amends [ADR 0046](0046-motion-rounder-shapes-and-one-shadow.md) on hover and press states, dialogs and the navigation of the settings, [ADR 0050](0050-browser-menus-and-popovers-in-the-overlay.md) on when the overlay gets ready, and [ADR 0052](0052-command-palette-and-tab-search-in-the-overlay.md) on the order of the settings in the command palette.

## Date

2026-12-08

## Context

On 0.1.0-beta.7, clicking around did not feel smooth:

- A click on a tab, or on its close button, changed nothing in the tab strip until the browser's state came back, which the window publishes at most once a frame, so the active tab and its surface moved only after that round trip.
- Many surfaces changed their color on hover without a transition, and only the icon buttons of the toolbar answered a press; tabs, chips, the buttons of the bookmarks bar and of the settings did not.
- The navigation of the settings jumped to a section, and its dialogs opened and closed without motion.
- The overlay got ready only when the pointer reached the menu button, so the first popover of another button, such as the shield, waited for the overlay's page.

The search of the settings found a setting only by the words of its texts: `AdBlocker` found nothing, and nothing told which of the rows that a search left was the one it named.

## Decision

- **Tabs answer the click at once.** The shell shows a tab that a click chose as active, with the surface sliding to it, and lets a tab that a click closes fade to half its opacity, before the browser answers; the address bar and the toolbar follow the chosen tab, so that what people type right after the click goes to it. The browser's state stays the truth: the first state that makes a tab active after the click, the chosen one or another, such as the new tab of a shortcut, ends what the click showed, and a closed tab fades until a state drops it; when the browser answered and its state still does not show the change after a second, the shell takes it back as well (`chosenTab`, `closingTabs` in `app/src/ui/shell/app-shell.ts`). A click on the active tab shows nothing at once. The fade of a closed tab starts where its opacity stands.
- **Hover and press:** surfaces that change their background on hover do so over `--motion-instant`; tabs, chips, the buttons of the bookmarks bar, of the settings and of the overlay's questions take `--surface-2` while pressed. On the settings page, a button or a choice that cannot be used stays unlit under the pointer, and the primary button of a dialog or of the restart bar keeps its accent. Rows that the arrow keys mark, as in the command palette, the suggestions and the menus, change at once, so that a held key never waits.
- **Dialogs** of the settings fade in and rise the last 4 px over `--motion-enter` with `--ease-out`, and leave over `--motion-exit` with `--ease-in`, as popovers do, with `@starting-style` and `transition-behavior: allow-discrete`.
- **The navigation of the settings glides** to a section with smooth scrolling, and marks only that section on the way. A link shows its setting at once, and with reduced motion, which sets `--motion-slow` to 0, the navigation jumps as well.
- **The overlay gets ready** once the pointer enters the rows of the window, not only the menu button; the focus of the menu button still makes it ready, and as before nothing makes it ready at the start, while the browser is idle or while Alt is down.
- **The search names the setting:** a row whose name, in any language, or whose further words hold every word of the search as a whole word is underlined with a wavy line in `--accent`, which fades in over `--motion-base`; when no name holds them, the first row whose other texts hold them is. A part of a word names none (`exactRows` in `app/src/ui/ui-kit/settings-index.ts`). The keywords of the content blocker name it _AdBlocker_ and _Ad-Blocker_ as well, and the name that the shield gives it, _Content blocker_ or _Inhaltsblocker_, is a further word of its switch, so that this name underlines the switch and not the toolbar, whose choice of the shield has the same name. The command palette, which searches the same rows, lists a row that the search names in this way right after a name that starts with the text and before every other match, so that Enter opens the switch for these names as well (`localGroups` in `app/src/ui/overlay/palette-model.ts`).

## Consequences

- A click on a tab shows the result in the next frame instead of after the round trip to the browser.
- The shell shows, for a moment, a state that the browser may not take: a tab that the browser does not show goes back once its state comes, at the latest a second after the browser answered.
- Every new motion takes its duration from the tokens, so reduced motion stops it, and `tools/design/check-tokens.ts` checks it.

## Alternatives

- **Waiting for the browser's state:** keeps one source of truth, but every click on a tab lags by a round trip and a frame.
- **Making the overlay ready at the start, or with any focus of the shell,** which the address bar takes when a window opens: the first popover of any button would be ready, but every window would hold the overlay's page from its start, also when nobody opens a popover.
- **Marking the words that match in every row**, as some browsers do: shows why a row was found, but not which row the search names.
