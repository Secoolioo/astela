# 0067. A larger, clearer interface

## Status

Accepted. Amends [ADR 0042](0042-density-and-text-size-scale-the-whole-interface.md) on the sizes of the densities and text sizes and on the size of icons, and [ADR 0051](0051-calmer-dark-mode-mixed-from-the-palette.md) on the strength of the dark lines and on the palette of True Dark.

## Date

2026-12-08

## Context

On 0.1.0-beta.7, with True Dark, the tabs at the left and the compact density on Windows, the menus, the spacing and the text were small, and several parts were hard to see:

- The compact density drew a toolbar of 32 px, tabs of 28 px, controls and menu rows of 24 and 28 px and spacing from 2 px; the medium text size set the text of the interface at 13 px on a line of 16 px. Icons were 16 px.
- The dark lines lay 3.5 to 4 % lightness above the color under the pointer and were drawn at 60 % (ADR 0051), so the lines between areas and the outlines of controls were faint.
- In True Dark, the address field (17 % lightness) hardly stood out from the toolbar (12 %), and the active tab of a vertical list (12 %) hardly from the black window; its lines lay at 24 % and its secondary text at 76 %.
- In the side navigation of the settings, a name that wraps, such as _Import from another browser_, ran out of its button, which had the fixed height of a large control.

## Decision

- **Densities a step larger:** the sizes stay on the 4 px grid; only the second spacing step of the compact density is 6 px.

  | Density     | Toolbar | Tab   | Controls (small, regular, large) | Row   | Spacing steps `--space-1` to `--space-7` |
  | ----------- | ------- | ----- | -------------------------------- | ----- | ---------------------------------------- |
  | Compact     | 36 px   | 32 px | 24, 28, 32 px                    | 44 px | 4, 6, 8, 12, 16, 24, 32 px               |
  | Normal      | 44 px   | 36 px | 28, 32, 36 px                    | 52 px | 4, 8, 12, 16, 24, 32, 48 px              |
  | Comfortable | 52 px   | 44 px | 32, 36, 44 px                    | 60 px | 6, 12, 16, 20, 32, 40, 56 px             |

- **Text sizes a step larger:** Small has the sizes that Medium had, Medium those of Large, and so on; the interface text of Medium, the default, is 14 px on a line of 20 px. The table is in the [design system](../architecture/design-system.md).
- **Icons of 18 px** in the shell and in the menus of the overlay, at every density, as ADR 0042 keeps icons at one size; favicons stay 16 px, the size they are drawn for.
- **Clearer dark lines:** `--border-1` of every built-in dark palette lies 6 % lighter, 9.5 to 10 % above the color under the pointer, and `--line-1` keeps 80 % of it instead of 60 %. The secondary text of the dark palettes is at 80 % lightness, Slate's at 79 %. The surfaces keep their even steps of 3.5 %.
- **True Dark:** fields at 20 %, the color under the pointer at 25 %, the secondary text at 82 % and the lines at 34 %. The window (0 %) and the panels (12 %) keep their black, and with them the window and toolbar colors of the theme.
- **Outlines where surfaces disappear:** the address field and the active tab of a vertical tab list carry a line of `--line-1` inside their edge, an inset shadow, so they keep their size; the focus ring of the address field takes its place.
- **Disabled buttons of the shell** keep 50 % of their color instead of 40 %.
- **Names wrap in the side navigation of the settings:** its buttons grow with their name from the height of a large control.
- **The browser process follows the tokens:** the heights that it needs for the window controls, the area of the page and the edge of rows that hide, `app/src/domain/windows/title-bar.ts` and `app/src/domain/windows/top-rows.ts`, take the new sizes; the edge is `--space-1`.

## Consequences

- Every view is larger: the compact density is close to what the normal one was, and the page starts 4 px lower for each row of the shell. A vertical list shows fewer tabs at once.
- Lines, fields and the active tab stand out in every dark theme, a custom one included, as it gets the stronger mix of `--line-1`; the light mode keeps its colors.
- The unit test of the themes checks the new distance of the dark lines, 9 to 10.5 % above the color under the pointer; the other checks of ADR 0051, such as the even steps and the contrast of 4.5:1, stay. An end-to-end test checks the outlines, the secondary text of True Dark and the size of the icons with the look of the report, and the test of the settings that no name of a section runs out of its button at the compact density.
- The screenshots of the README and the website are taken again with the next release.

## Alternatives considered

- **A larger default density or text size only:** whoever chose Compact or Small would keep the cramped look, and the report came from the compact density.
- **Larger steps between the dark surfaces:** the window and toolbar colors would change, also those that the window controls take, and the even steps of ADR 0051 with them; an outline makes the field and the active tab clear where their surface does not.
- **Icons that scale with the density:** ADR 0042 keeps icons at one size so that their strokes stay sharp on the pixel grid.
