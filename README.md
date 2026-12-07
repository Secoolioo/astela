<p align="center"><img src="assets/brand/logo.webp" alt="Astela" width="240"></p>

# Astela

A desktop browser for Windows, macOS and Linux, built on Chromium through Electron and written in TypeScript. It has no telemetry, no ads, no sponsored tiles, no news feed and needs no account.

> **Status:** early development. The current beta, 0.1.0-beta.7, is on the [releases page](https://github.com/Secoolioo/astela/releases); the [roadmap](docs/roadmap.md) lists every milestone.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/screenshot-dark.png">
  <img src="assets/screenshots/screenshot-light.png" alt="Astela showing the architecture overview of its website" width="1280">
</picture>

## In place

- **Browsing:** tabs at the top, at the bottom or at either side, find in page, zoom per site, full screen, downloads, site permissions, popups and private windows; a page that cannot load says why.
- **Your data:** history with search, bookmarks with a bar, session restore, and the import of bookmarks, history and open tabs from other browsers.
- **Content blocker** with the default filter lists of uBlock Origin, on from the first start, with a switch per site.
- **Customization:** a settings page with search, themes and colors of your own, density, text size and fonts, a toolbar and a new tab page to arrange, search engines with keywords and `!bangs`, and keyboard shortcuts of your own.
- **Look and tabs:** tabs with the icons of their pages that animate, can be dragged, pinned and muted and have a menu of their own; an address bar that shows the site first with the security of its connection and suggests open tabs, bookmarks and visited pages; window controls in the top row of the browser.
- **Dark mode:** calmer lines and evener surfaces, mixed from the colors of the theme.
- **Menus:** the browser menu with its zoom row, the bookmark star and the folders of the bookmarks bar open as popovers.
- **Command palette:** `Ctrl+K` (`Command+K` on macOS) finds and runs commands, and finds open tabs, bookmarks, history and settings; `Ctrl+Shift+A` (`Command+Shift+A`) searches the open tabs alone.
- **Session:** each tab comes back with its back and forward history, and the last session also after a crash.
- **Sleeping tabs:** tabs go to sleep from their menu or after a time, and wake when they are shown.
- **Split view:** two tabs side by side, with a divider to move.
- **Tab groups:** named, colored groups of tabs that collapse and come back after a restart.
- **Workspaces:** named sets of tabs in each window, switched with a list and shortcuts.
- **Reader view:** a button by the address bar, `F9` (`Option+Command+R` on macOS) and the browser menu show the article of a page alone, in the colors and the font of the browser.
- **Picture in picture:** a button by the address bar, the browser menu and the context menu of a video show a playing video in a small window above other windows.
- **Layouts:** Classic, Compact with the address bar in the row of the tabs, Zen with the tabs and the toolbar hidden until they are needed, and Vertical, in the settings and the setup guide.
- **Site information:** a click on the connection in the address bar shows the connection and the certificate of a site, its permissions with a switch each, its cookies and site data, and the content blocker on the site.
- **Privacy:** no telemetry, HTTPS-First, DNS over HTTPS, blocked third-party cookies and clearing browsing data.
- **Packages** for Windows (NSIS installer, and an MSI from the first stable release), macOS (disk image) and Linux (AppImage, deb, rpm), for x64 and arm64. CI installs and starts every format on every change.
- **Signed updates** with delta downloads. After two failed starts, the previous version comes back on its own. deb and rpm packages update through APT and DNF repositories.
- **Policies** from the Windows registry, macOS configuration profiles and JSON files on Linux, read before the first window opens, among them a proxy and lists of blocked and allowed addresses. The [admin guide](docs/admin/README.md) describes the packages, their updates and every policy.
- **Performance budgets**, measured against a bare Electron app on all three systems for every change: start-up at most 120 ms and 25 % slower than the bare app (on macOS still a target: its CI runners show 10 to 60 %, and the gate there stops at 75 % until the shell starts faster), idle memory at most 60 MB above it (50 MB on macOS), idle CPU at most 0.5 % of one core. See [performance](docs/architecture/performance.md).
- **Security fixes** from Electron ship in a patch release within 72 hours, critical ones within 24 hours.

## Planned for 0.1.0

- Saved passwords and autofill.

## Documentation

- [Architecture overview](docs/architecture/overview.md) and [decision records](docs/adr/README.md)
- [Design system](docs/architecture/design-system.md)
- [Maintainer workflow](docs/maintainers/WORKFLOW.md)

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started and [SECURITY.md](SECURITY.md) to report vulnerabilities.

## License

Astela is licensed under the [Mozilla Public License 2.0](LICENSE).
