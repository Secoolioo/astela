# Changelog

All notable changes are listed here, newest first. Versions follow [Semantic Versioning](https://semver.org); prereleases (`-beta.N`) are published on the beta channel.

## [0.1.0-beta.7] - 2026-12-07

The seventh beta brings tab groups, split view, sleeping tabs, workspaces and a command palette (`Ctrl+K`), a reader view, picture in picture, new layouts and a site information panel. Administrators get policies for proxies and for URL block and allow lists, and a published policy reference. Several hardenings of policies, certificate warnings and sign-in prompts are listed under Security. Installed copies of 0.1.0-beta.6 receive it as an update.

### Fixes

- Policies: a running browser follows the update policies at once, when a window gets the focus and every 15 minutes, and `UpdatePolicy` `0` stops a running download and drops a downloaded update. Values in Chrome's formats are accepted, a managed value stays locked, every policy value that does not apply is logged and named on the settings page, and About in the browser menu shows the state of updates with **Check for updates**.
- Privacy: the browser downloads no spell-check dictionaries on Windows and Linux, keeps the files of a profile private to their owner on Linux and macOS, and sends the user agent and client hints of Chrome. The shield counts the blocked requests of the page on screen.
- Pop-ups: a pop-up that no click opened is blocked, and a pop-up that is allowed gets the size and frame it asks for.
- Page dialogs: dialogs of a page and questions of the browser stay in their own tab, a page that asks again and again can be stopped, and closing, reloading or leaving a page in which you typed asks first. Reopen closed tab brings back the history and the typed text of the tab.
- Private windows: a private window closes with its last tab; while its downloads run, it asks first whether to keep downloading or cancel them.
- Media: sound plays only after a click, as in other browsers; the browser asks which security key or passkey to use; a page that needs protected video or music, which cannot play yet, shows a sign in the address bar that explains why; and web features that cannot work are turned off. A notice names the site for a moment when a page takes the whole screen or the pointer.
- Keyboard: Tab and Shift+Tab move through the toolbar, the page and its frames; F6 moves between the toolbar, the page and the address bar on Windows and Linux; the arrow keys, Home, End, Enter, Space and Delete work in the tab strip; and the setup guide and the bookmarks page can be used with the keyboard alone.
- Developer tools: closing them with their key no longer ends the browser on Windows.
- Downloads: a canceled download that is tried again is saved under its own name.
- Permissions: the question of a site that asks again right after its first question closed is kept.
- Tabs: the new tab page is called a new tab until its title comes, instead of showing its address.
- Start: the browser's own pages load again after the network service restarts.

### Features

- Tab groups: tabs can be put in named, colored groups that collapse and come back after a restart.
- Split view: two tabs can be shown side by side.
- Sleeping tabs: a tab can be put to sleep from its menu or after a time, and wakes when it shows.
- Workspaces: named sets of tabs are kept per window, and you can switch between them.
- Session: each tab comes back with its back and forward history, and the active tab with its scroll position and what you typed into its fields; windows come back in full screen, and after a crash the last session comes back at the next start.
- Command palette: `Ctrl+K` finds and runs commands, and opens tabs, bookmarks, history and settings.
- Reader view: the article of a page shows in a reader view that follows the look of the browser.
- Picture in picture: a playing video can be shown in picture in picture from the address bar and the menus.
- Site information: shows the connection, the certificate, the permissions and the data of a site.
- Layouts: choose Classic, Compact, Zen or Vertical in the settings or the setup guide; the address bar can sit in one row with the tabs, and the tabs and the toolbar can hide until you need them.
- Menus: the browser menu, the bookmark star and bookmark folders open as popovers; the lines and surfaces of the dark mode are calmer.
- Enterprise policies: the proxy policies (ProxyMode, ProxyServer, ProxyPacUrl and ProxyBypassList), AuthServerAllowlist, URLBlocklist and URLAllowlist apply. Proxy and authentication policies apply only from machine-wide mandatory sources.
- Save as PDF: a new command under More tools in the browser menu, in the File menu on macOS and in the command palette saves a page as a PDF, on the paper size of your region.
- Windows: **Close window** (`Ctrl+Shift+W`, `Command+Shift+W` on macOS) closes a window with all its tabs.
- Context menus: Save image, video and audio as ask where to save the file; streamed media that cannot be saved is greyed out.
- Administrators: a guide in `docs/admin` describes the packages for Windows, macOS and Linux, how each is updated, and how to manage the browser with policies, with a reference of every policy.

### Performance

- Start: the rows of the settings page and the stand-in answers, and the main process code that the first window does not need, load when they are first used.

### Security

- Windows: `reg.exe` starts from `C:\Windows\System32`; the folder that `SystemRoot` names counts only where Windows lives elsewhere, so a changed environment cannot redirect it.
- Policy cache: sensitive policies (proxy, update address, search address, encrypted DNS and AuthServerAllowlist) are kept out of the policy cache, and none is taken from it.
- Policy files: a policy file that is no valid JSON is reported with its line and column, without quoting what it holds, and a file that cannot be read is reported as unreadable.
- Command line: the switches for remote debugging and for ignoring certificate errors are dropped when DeveloperToolsAvailability is 2 or SSLErrorOverrideAllowed is false.
- Certificate warnings: there is no way past a warning for a revoked or invalid certificate, or on a site that asked for secure connections only (HSTS, and the `.app`, `.dev` and `.page` domains).
- Sign-in prompts: a prompt for another site or realm waits instead of replacing the one shown, opens with empty fields and accepts Sign in only after a short moment.
- AppImage: the help page for the sandbox says that the AppArmor fix allows namespaces to every program under its path, for every user.

## [0.1.0-beta.6] - 2026-11-12

The sixth beta gives the browser its new logo and a calmer, more modern look. Tabs show the icons of their pages, move smoothly and can be dragged, pinned and muted; the address bar shows the site first, says how secure its connection is and suggests open tabs, bookmarks and visited pages; and the window controls move into the top row of the browser. Installed copies of 0.1.0-beta.5 receive it as an update.

### Fixes

- Start on macOS: after Astela quit unexpectedly, macOS no longer asks at the next start whether to reopen its windows, a question that held back the start until someone answered. Astela reopens its windows itself, as the setting **Open** on startup says.

### Features

- Tabs: each tab shows the icon of its page, a ring while the page loads and a button that mutes a tab that plays sound. Icons load like the images of the page, without cookies; the filter lists block them where they block the images of the page, and private windows keep theirs apart. Tabs open, close and move with short animations, and a surface slides to the active tab. A tab can be dragged to another place; with many tabs, the tabs narrow down to their icons and the tab strip scrolls, also with the mouse wheel.
- Tab menu and pinned tabs: a right click on a tab opens a menu to open a new tab next to it, to duplicate, pin, mute or close the tab, or to close the other tabs or those after it. Pinned tabs stay at the start, show only their icon and come back after a restart. `Ctrl+1` to `Ctrl+8` choose a tab and `Ctrl+9` the last one (`Command` on macOS), also on most keyboards whose top row types other characters, such as French and Czech ones; on Windows and Linux, `Ctrl+Shift+PageUp` and `Ctrl+Shift+PageDown` move the active tab.
- Address bar: shows the site of a page first, without `https://`, and a chip next to it says whether the connection is secure, not secure, or a page of Astela; a site whose certificate you accepted after its warning counts as not secure. What you type stays with its tab until you enter it or press Escape, and a bar along the bottom of the toolbar shows that the active tab loads.
- Suggestions: while you type, a list below the address bar suggests what Enter will do, open tabs to switch to, bookmarks and visited pages. The arrow keys and Enter or a click choose a suggestion; Escape closes the list and keeps what you typed.
- Title bar: the window controls are drawn in the top row of the browser, so pages get more room. The setting **Title bar** keeps the title bar of the system instead, after a restart.
- Logo and colors: Astela has a new logo and application icon, and the colors of the logo are the colors of the browser: its violet is the default accent, and progress, such as the loading of a page or of a download, shows in its blue. An accent that you chose stays.
- Controls: switches with a sliding knob, softer segmented controls, buttons that give way when pressed, and a bookmark star that pops when it is set.
- Design: shared tokens for motion, radii and shadows; when the system asks for reduced motion, nothing moves.

### Performance

- The session is saved again only after a change that it keeps, such as a new address, a new title or a pinned tab, instead of after every change of a tab, such as its loading progress.

## [0.1.0-beta.5] - 2026-11-12

The fifth beta lets you adjust the browser to the way you work. The settings page finds every setting, shows what you changed and saves the settings in a file; themes, the density, the text size and the fonts change the look; the toolbar, the new tab page, the search engines and the keyboard shortcuts can be changed; and new privacy settings open sites over HTTPS first, look up addresses over encrypted DNS and block third-party cookies. Installed copies of 0.1.0-beta.4 receive it as an update.

### Fixes

- Address bar: an address that is selected as a whole stays selected when the page changes it, for example on a redirect, so that typing replaces it.
- New tab page: typing right after a new tab opened, or right after the start, goes on in the address bar; before, the new tab page could take the focus while it loaded, and the keys went to the page.
- Find in page: Enter right after typing goes on to the next match also while the page still looks for the typed text; before, it could stay on the first match.
- Windows: on Linux, a window that closes right after it opened, such as a popup that closes itself at once, no longer makes the browser crash.
- Windows: a link from another app, and on macOS an item of the menu bar, opens in a window that is still open, also when another window closed right after it opened.
- Errors: an error in the browser process that no code catches is written to its log; before, a box showed it and kept the browser from quitting.

### Features

- Settings page: a search field finds settings by their names, their descriptions and other words, in English and in German, and a wide window lists the sections at the left. Every section and every setting has an address of its own, such as `app://settings/#privacy`. **Show changed settings** lists what differs from the defaults; settings can be reset one by one or all at once, saved in a file and read from one. Settings that a policy sets show a lock, and recommended ones say so.
- Language: the browser can use English or German instead of the language of the system, and **Restart now** applies the change with the windows and tabs that were open.
- Appearance: themes, namely Astela, Paper, Forest, Ocean and Slate in a light and a dark mode, and True Dark with a black dark mode for OLED screens, and colors of your own, with a warning for text with too little contrast, saved in and read from theme files. The density now also sets the size of buttons and fields and the space between them, in the browser's own pages as well. New settings set the text size and the font of the browser, the default fonts and text size of web pages, and the zoom of sites that you have not zoomed. Controls and larger surfaces have slightly rounder corners.
- Toolbar: the buttons of the bookmark star, the content blocker and the downloads can be shown, hidden and ordered, and a home button opens a page of your choice (`Alt+Home`, `Command+Shift+H` on macOS).
- New tab page: the search field and a clock can be shown or hidden, and the page can show up to 12 shortcuts of your choice, up to 8 of your most visited sites and a background of one color, a gradient or an image of yours.
- Search: a keyword before a search, such as `@google`, searches with that engine; search engines of your own can be added; and a `!bang` such as `!w` searches a site, here Wikipedia.
- Keyboard shortcuts: the shortcut of each command can be changed on the settings page, which asks before it takes keys from another command, and reset; the menus show the shortcuts you chose. Keys that type or edit text, such as pasting, stay with the pages.
- Start: the browser can open a list of pages at start.
- Downloads: the folder of downloads can be chosen, which saving a page suggests as well, and the browser can ask where to save each file.
- Clear browsing data: clears the history of a time range, cookies and other site data, and the cache.
- HTTPS-First: sites open over HTTPS, also from `http://` links; a site without a secure connection, or without an answer within 10 seconds, shows a warning before its insecure address loads. Local addresses, such as `localhost` or the `fritz.box` of a router, keep theirs.
- Secure DNS: addresses are looked up over DNS over HTTPS where the provider of the system offers it, or always with a provider you choose.
- Third-party cookies: blocked by default, by Chromium's own blocking, in requests and responses and for the scripts and workers of other sites; a change of the setting takes full effect after a restart, which the settings page offers.
- Policies: `RestoreOnStartup`, `RestoreOnStartupURLs`, `HomepageLocation`, `ShowHomeButton`, `DownloadDirectory`, `PromptForDownloadLocation`, `ApplicationLocaleValue`, `HttpsOnlyMode`, `HttpAllowlist`, `DnsOverHttpsMode`, `DnsOverHttpsTemplates` and `BlockThirdPartyCookies`.

### Performance

- Each start reads less code: the code of the main process is minified, with the names of functions and classes kept for stack traces, and rarer requests of the toolbar load when they are first needed. The main process now reads 117 KiB before its first window, down from 148 KiB in 0.1.0-beta.4.

### Security

- Electron 45.2.3 with the current Chromium security fixes.

## [0.1.0-beta.4] - 2026-11-10

The fourth beta fixes what a test of 0.1.0-beta.3 on real websites found and adds the basics of a browser for every day. Sites that the content blocker broke, such as YouTube, load again; the browser's own pages scroll; pages that cannot load say why; and find in page, zoom, full screen, the developer tools, printing, site permissions, downloads, popups and private windows work as in other browsers. Installed copies of 0.1.0-beta.3 receive it as an update.

### Fixes

- Content blocker: sites whose pages stayed empty or broke with the blocker on, such as YouTube, load again. Each scriptlet runs in its own scope and in the world it was written for, with its arguments as the filter lists give them, and element hiding rules apply as user style sheets, which pages cannot override. The first requests of a page count for that page, not for the page before it.
- Content blocker status: when its filter data is missing or cannot be read, the shield in the address bar and the settings page say that the blocker does not work, instead of showing it as active.
- The browser's own pages, such as the settings, the history and the bookmarks, scroll when they are taller than the window.
- Policies are read again whenever a window gets the focus, as the guide for administrators says, not only every 15 minutes.
- The menu bar of macOS shows all of its menus in German on German systems, and with no window open, New Window and New Tab open one window.

### Security

- On Windows, the browser starts the registry tool of the system by its full path, so that a file of the same name in the working directory, such as one that a site saved in the downloads folder, never runs.

### Features

- Content blocker: serves the replacement resources of uBlock Origin for `$redirect` filters, applies `$removeparam`, `$csp`, procedural element hiding filters such as `:has-text()` and `:remove()`, and `$popup` filters, and turns it off for a whole site, such as every subdomain of `example.com`, while each site of a hosting platform such as `github.io` stays a site of its own. The shield opens a popover with the number of blocked requests, a switch for the site and a reload button. The settings list the sites without blocking and offer two optional lists, against cookie notices and against annoyances.
- Problem pages: a page that cannot load shows the reason and Try again; a page whose process crashed offers Reload; the browser asks whether to wait for a page that stops responding. A certificate that is not trusted shows a warning, and only Continue anyway opens the site, for the rest of the session. A site or proxy that wants a user name and password asks in a dialog.
- Page tools: find in page (`Ctrl+F`, `F3` and `Shift+F3`), zoom per site (`Ctrl+Plus`, `Ctrl+-`, `Ctrl+0`, and on Windows and Linux Ctrl with the mouse wheel, shown in the address bar and in every tab of the site), full screen (`F11`, and videos in full screen), reload without the cache, printing, saving pages, the page source and the developer tools (`F12`, and Inspect in the context menu), and PDF documents in the tab. macOS uses the usual Command shortcuts.
- Site permissions: sites ask before they use the camera, the microphone, the location, notifications or the clipboard, and share a screen or a window only after you picked it. The question takes clicks a moment after it shows, so a double click answers no question by accident, and only the tab in front asks. The answers are kept per site, and the settings list them, to change or remove.
- Downloads: files are saved in the downloads folder without a question, under a free name; on macOS they carry the mark of files from the internet, so the system checks them before they open. A button in the toolbar shows their progress and opens the list, where downloads can be paused, resumed, canceled, opened, shown in their folder, tried again or removed; `Ctrl+J` (`Command+Option+L` on macOS) opens it.
- Windows and popups: pages that a script opens keep their opener, so sign-in and payment popups work; a popup with a size gets a window of its own. A middle click opens a link in the background, a click with Shift in a new window. Pages that a page opened stay open when it closes. `Ctrl+N` opens a new window, and windows open where they were at the last start, fitted to their screen.
- Private windows: `Ctrl+Shift+N` (`Command+Shift+N` on macOS) opens a dark private window that keeps no history and no session; its cookies and site data stay in memory and are deleted when the last private window closes.
- Browser menu: new windows and private windows, the downloads, the zoom, find, print, save, the source and the developer tools, About and Quit; macOS gets a File menu.
- Policies: `SSLErrorOverrideAllowed`, `DeveloperToolsAvailability`, `PrivateModeAvailability`, `ContentBlockerCookieNoticesEnabled` and `ContentBlockerAnnoyancesEnabled`.

### Performance

- More code loads when it is first needed, such as the handlers of the browser's own pages, the code of the filter engine, the policy readers of each system, the rollback, the bookmarks, the color solver for a custom accent and the code that shuts the browser down, so the start stays within its budget with the new features.
- The browser's own pages, such as the shell and the new tab page, load in the renderer that their view started instead of in a second one, and the policies are read only once while the first window opens, so the window is ready sooner, on Windows in particular.

## [0.1.0-beta.3] - 2026-11-01

The third beta makes the browser usable for everyday testing: a setup guide, a new tab page, settings, a content blocker, history, bookmarks, the restore of the last session and the import from other browsers. Installed copies of 0.1.0-beta.2 receive it as an update, and the setup guide opens once after the update.

### Features

- Setup guide: on the first start of every profile, also after this update, a guide in the first tab sets the color mode and accent color, where the tabs are, the density and the bookmarks bar, the search engine, the import from other browsers, the content blocker and the default browser. Every choice applies at once, every step can be skipped, and the settings page opens the guide again.
- New tab page: new tabs show a start page with a search field for the chosen search engine.
- Settings page: the color mode (System, Light or Dark), the accent color from presets or any color, the density, the tab strip at the top, bottom, left or right, the bookmarks bar, what opens on startup, the search engine (DuckDuckGo, Google, Bing, Startpage, Ecosia, Brave Search, Qwant or a custom search address), the content blocker, the default browser and the import. Settings that a policy sets are shown as managed. The menu at the right end of the toolbar opens the settings, the history and the bookmarks.
- Content blocker: blocks ads and trackers with the filter lists that uBlock Origin enables by default, except Peter Lowe's list, whose terms do not allow redistribution, including their element hiding rules and scriptlets, also in frames. It is on by default; the shield in the address bar shows how many requests it blocked on a page, and its menu turns it off for a site.
- Session restore: the browser reopens the windows and tabs of the last session; restored tabs load when they are first shown.
- History: the history page lists the visited pages by day, finds them by words of their title or address, and removes single pages or all of them.
- Bookmarks: the star in the address bar bookmarks a page (Ctrl+D, or Command+D on macOS); the bookmarks page organizes bookmarks in folders; the bookmarks bar shows them below the toolbar (Ctrl+Shift+B, or Command+Shift+B on macOS).
- Import: bookmarks, history and open tabs from Google Chrome, Microsoft Edge, Brave, Vivaldi, Opera, Chromium, Firefox, Zen, LibreWolf, Floorp and Waterfox, with one click per profile, while the other browser keeps running. Open tabs come from Firefox-based browsers.
- Default browser: links from other apps open in a new tab of the window used last, and the browser can become the default browser on Windows, macOS and Linux, except as an AppImage or an MSI installation.
- Policies: `ContentBlockerEnabled`, `TabStripPosition`, `BookmarkBarEnabled`, `SetupGuideEnabled`, `ImportEnabled` and `DefaultBrowserSettingEnabled`.

### Performance

- The policies are read while Electron starts instead of before, which shortens the start on Windows.
- The bundles leave out documentation comments, and code that only some starts need, such as the update feed, loads when it is needed, so less code loads at the start.

## [0.1.0-beta.2] - 2026-11-01

The second beta adds context menus and the keyboard shortcuts that are usual on each system. Installed copies of 0.1.0-beta.1 receive it as an update: through the update feed for the Windows installer, the AppImage and macOS, and with the system updates for deb and rpm packages.

### Features

- Context menus for links, images, selected text, text fields and the page itself, shown as native menus of the operating system in English or German. Links and images open in a new tab in the background, link and image addresses and images can be copied, and selected text can be searched with the search engine of the address bar. Text fields, including the address bar, have Undo, Redo, Cut, Copy, Paste and Select all.

### Fixes

- Keyboard shortcuts follow the conventions of each system. On macOS, Command+[ and Command+] go back and forward, and Command+Left Arrow and Command+Right Arrow move the cursor in text as everywhere on macOS. New shortcuts include Ctrl+Page Up and Ctrl+Page Down to switch tabs and F6 or Alt+D for the address bar on Windows and Linux, and Command+Option+Left Arrow and Command+Option+Right Arrow to switch tabs on macOS. The back and forward buttons of a mouse go back and forward over the page and over the toolbar.
- The website shows the screenshots of the current release again; the light screenshot of 0.1.0-beta.1 was blank.

### Security

- Electron 45.2.1 instead of 45.0.0, with Chromium 156.0.8078.75 (was 156.0.8078.48) and Node.js 24.22.1 (was 24.22.0). They bring the security fixes released since the first beta.

## [0.1.0-beta.1] - 2026-10-29

The first beta: a minimal browser that already runs through the complete package, update, release and website chain. It is meant for testing, not for daily use yet.

### Features

- Browser windows with tabs and an address bar that tells addresses from searches. Tabs open, close, switch and reopen after closing; pages go back, forward and reload, from the toolbar or with keyboard shortcuts.
- Security baseline: every page runs sandboxed and isolated, permission requests are denied, and web pages cannot open the browser's internal pages. The browser sends no telemetry.
- Policies from the Windows registry, macOS configuration profiles and JSON files on Linux, read before the first window opens.
- Signed updates on the beta channel with delta downloads. If a new version fails to start twice, the previous version comes back on its own.

### Packaging

- Windows installer (NSIS), macOS disk image and Linux AppImage, deb and rpm packages, each for x64 and arm64. MSI packages start with 0.1.0, the first stable release. The Windows installer closes a running browser without PowerShell or WMI, whose queries took minutes on some systems.
- APT and DNF repositories for the deb and rpm packages. Installing a package adds its repository, so the browser updates with the system.
- Every release ships `SHA256SUMS` with two signatures, a software bill of materials and build provenance attestations, so every download can be verified.

### Documentation

- Website with a download page, the roadmap, the architecture documentation and decision records, the maintainer workflow, an API reference and this changelog.
