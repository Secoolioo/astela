# Security and privacy

> **Status:** partly implemented. The Electron hardening baseline exists; the rest of this page is design. See [implementation status](#implementation-status).

Security and privacy are two of Astela's core [principles](principles.md): the Chromium sandbox, process isolation, validated IPC, signed updates and fixed response times for security fixes, with no telemetry and local data. This document covers the hardening of the Electron embedding, network security, the supply chain, response times, documented limits and privacy. To report a vulnerability, follow [SECURITY.md](../../SECURITY.md).

## Electron hardening

Every item in this section is designed to be covered by an automated test.

### Web preferences

- The sandbox is on for every renderer (an Electron default since Electron 20).
- `contextIsolation` is on.
- `nodeIntegration` is `false`.
- `webSecurity` stays on; `allowRunningInsecureContent` and experimental features stay off.
- There is no `<webview>`: `will-attach-webview` is always denied.
- Web tabs have no bridge and no capability. Their one preload is the frame preload of the content blocker, which exposes nothing to the page; see [the frame preload](#the-frame-preload) below and [IPC](ipc.md#the-frame-preload). The browser's own scripts for pages, such as the reader view's, run in an isolated world of their own and only read the page; the reader view checks the page of the active tab by itself once its main frame has loaded, and shows the article in a document without scripts ([ADR 0057](../adr/0057-reader-view-and-picture-in-picture-in-isolated-worlds.md)).
- Internal pages get a capability-scoped preload that exposes only the IPC channels they need (see [IPC](ipc.md)).
- Every tab view has `focusOnNavigation: false`, so a page cannot take the focus, and with it the keys that people type, by loading another page. In a [split view](../adr/0054-split-view-with-two-tabs-side-by-side.md), only a click into a side gives its page the focus and makes its tab the active one; the browser gives the focus to the page of the active tab itself. The shell's view has `focusOnNavigation: false` too, so that its own first load never takes the focus from the page that the first window shows ([ADR 0065](../adr/0065-keyboard-focus-between-the-toolbar-and-the-page.md)).
- A page tells the browser only that Tab or Shift+Tab left its end or its start (`page.tabOut`), from its top frame; the browser then moves the focus to the toolbar only while that page's view has the focus and none of its frames has it, so a page cannot move the focus anywhere else, or while it lies in the background.

### Navigation and window guards

- `setWindowOpenHandler` lets pages open only tabs and popup windows of the browser, never free-floating windows, and only within five seconds of an input that a person gave the page, one window per input (the pop-up blocker, [ADR 0061](../adr/0061-pop-up-blocker-and-compact-popups.md)).
- The shell, the overlay and internal pages must never navigate away from `app://`; `will-navigate` and `will-redirect` guards enforce this.
- Web tabs can neither navigate to, embed nor load `app://` pages.
- A tab that comes back with its history, after a restart or when it wakes, restores only entries of the kind of their view: web pages in web views, and in the view of one of the browser's own pages, which has its preload, only that page. `navigationHistory.restore()` loads whatever address an entry has, also a `file:` address in a web view, so a changed `session.json` could otherwise bring a web page into a view with a preload, or a local file into a tab ([ADR 0053](../adr/0053-sleeping-tabs-and-an-exact-session.md)). Page states are kept only as base64 text, at most 32 KiB per entry and 128 KiB per tab.
- Web pages cannot mark parts of the window that move it: a user style sheet in every web document keeps `app-region` and `window-drag` of every element at their initial value, so with the title bar of the browser, no page takes clicks from the tabs, the address bar or the overlay ([ADR 0048](../adr/0048-title-bar-drawn-by-the-browser.md)).
- While the tabs and the toolbar [hide](../user/layouts.md#tabs-and-toolbar-that-hide), a page can try to draw an address bar of its own at its top. The title row of Windows and Linux shows the connection and the site of every web page, also of an empty page that another page fills, as `about:blank`, and of a page that a site made itself, by the host of that site; the rows show for 1.5 s when the visible tab changes or its page shows another site; a popup never hides its rows; a tab that shows a problem shows them; and the questions of sites for permissions name the site. The shell lies above the page only cut to its rows, so it never takes the clicks of the page below them, and the hidden rows below the page move no window ([ADR 0058](../adr/0058-layout-presets-and-top-rows-that-hide.md)).
- `shell.openExternal` is limited to allowlisted schemes and requires confirmation.

### Dialogs of pages and the question to stay

- `alert()`, `confirm()` and `prompt()` never reach a box of the system that disables the window: the browser takes Electron's internal handler of every page of a web session and asks the dialog over the page of its tab alone, named by the origin of the frame that asks, so a page cannot imitate the browser's own questions or hold the tab strip, the window's controls and the shortcuts. A tab in the background gets OK for `alert()` at once, whose message shows once the tab shows, and Cancel for `confirm()` and `prompt()`, as in Chromium, so that no question that nobody sees holds a page and the other pages of its process. A dialog gets Cancel when its page loads another document, closes or crashes, and, from the second dialog of a page on, whichever of its frames asks, the question offers to stop the dialogs of the page and of its embedded pages until the page loads another document; a page that asks in a loop ends its loop then, also one whose frames ask from ever new origins. `prompt()` comes from the frame preload, which asks with a synchronous message that always gets an answer, and caps the message and the text. When an update of Electron changes its handler, the page keeps Electron's box, with `safeDialogs`, and the log records an error ([ADR 0060](../adr/0060-page-dialogs-and-leave-questions-in-the-tab.md)).
- A page that asks to stay, with `beforeunload`, is asked about with a box of the system before people leave it, reload it or close its tab; Chromium asks only once people used the page. The box holds the browser process while it is open, because Chromium reads the answer as soon as the page's `will-prevent-unload` returns; a question in the overlay is planned later. A tab that people close asks its page only when they typed into it, as `close({ waitForBeforeUnload: true })` gives the page a user activation; after **Cancel**, such a page holds that activation for a few seconds. Every close that the browser makes itself, such as sleep, stays silent ([ADR 0053](../adr/0053-sleeping-tabs-and-an-exact-session.md)).

### The frame preload

The frame preload (`app/src/preload/frame.ts`) runs in the frames of web pages, sandboxed, with context isolation and without Node; Electron runs no preload in some documents, such as an iframe that keeps its initial `about:blank` document and the first, empty document of a page that a script opened with an address, before the address loads (see [IPC](ipc.md#the-frame-preload)). It exposes nothing to the page: it has no `exposeInMainWorld`, and no `ipcRenderer` or other object of the browser reaches the page. What it does put into the page's own world, with `contextBridge.executeInMainWorld`, are three wrappers that replace or wrap built-in functions of the page, before its scripts run:

- `window.prompt`, which asks the browser the question of the page ([ADR 0060](../adr/0060-page-dialogs-and-leave-questions-in-the-tab.md));
- the wrapper of requests for protected playback, which tells the browser once that such a request failed;
- on Linux and macOS, the wrapper of `navigator.credentials.create()` and `get()` for security keys and passkeys (see [Security keys and passkeys](#security-keys-and-passkeys)).

Each function is sent as its source text and keeps what it needs inside itself; what it reports goes to a function of the preload's world, which the page does not get. The page's own world is still the page's: its scripts can read the wrappers' text and replace them. The browser therefore treats every message of the frame preload as input of the page. Its listeners answer only frames of web sessions, take the address and the site from `event.senderFrame` and never from the message, accept only the shapes and sizes they expect (for example a boolean for `page.tabOut`, a key system of at most 100 characters for `media.protected`, a number for a request of a security key), and limit what a page can cost: at most eight questions for security keys wait per page. The frame preload sends `page.activation` at most every 100 ms, but the browser sets no limit of its own: it counts every report from the page of a tab that it follows, and a report only takes note of an input of that page. The browser's own views and pages never run this preload. The two synchronous channels, `blocker.frame` and `page.prompt`, always get an answer, so that no page, and no other page of its renderer process, waits forever; the browser process answers them without blocking its own thread.

### Content Security Policy

All `app://` pages use a strict Content Security Policy and Trusted Types, and every file is sent with `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: same-origin`. Validation code stays CSP-safe because the schema library does not use `eval` or `new Function`.

The pages are sent without a `Cross-Origin-Opener-Policy`. That policy keeps a page apart from the windows that open it and that it opens, and the browser's own pages have none: they cannot open windows, and web pages can neither open nor navigate to them. With the policy, a page cannot load in the renderer that its view started with its empty first document, so every view of the browser started a second renderer before its page could run (see [performance](performance.md#mandatory-techniques)).

### Permission handlers

Electron grants every permission by default (as of October 2026). Astela therefore installs request, check and device permission handlers on **every** session, including sessions created later (`session-created`):

- The camera, the microphone, the location, notifications and reading the clipboard are asked for per origin in the overlay, and the answer is stored ([ADR 0038](../adr/0038-site-permissions-asked-in-the-overlay.md)). Without an answer, the request is refused. Only the page of the active tab asks, which in a split view is the side with the focus; the question shows over its side, and the other side is treated like a tab in the background, so that a site cannot borrow the trust of the site in the address bar ([ADR 0054](../adr/0054-split-view-with-two-tabs-side-by-side.md)).
- The sign-in prompt for a site or a proxy (`app/src/main/login-prompt.ts`) is never replaced while it shows: a request of another host, realm or proxy waits until it has closed and then asks with empty fields, so that what someone types cannot reach a site that took its place. Its **Sign in** button, like the buttons of a question for permissions, takes clicks only half a second after it shows.
- Full screen, pointer lock and writing to the clipboard are granted; sharing the screen asks with a picker for every request.
- Everything else, such as `local-network`, `loopback-network`, `local-fonts`, `window-management`, `idle-detection` and `sensors`, is refused, and the browser's own pages get no permissions.

The permission handlers, the navigation and window guards and the `app://` registration belong to the kernel, not to an optional module. They cannot be disabled and will stay in effect with every optional module turned off and in safe mode. Tests will check that a permission stays denied with the `permissions` module disabled and that a web tab cannot open `app://settings`. See [modules](modules.md) for the kernel and module boundaries.

### Certificates

- Client certificates are never selected automatically. The `select-client-certificate` handler will call `preventDefault()` and show a selection UI.
- Certificate errors will show a dedicated interstitial page. It offers no way past a certificate that is revoked or broken, nor on a site that asks for secure connections only: one of `.app`, `.dev` and `.page`, or one that sent `Strict-Transport-Security` in the session ([ADR 0066](../adr/0066-no-way-past-some-certificate-warnings.md)).
- A certificate that the user accepts after the warning holds for its host and fingerprint for the rest of the session of the page (`app/src/platform/electron/certificates.ts`). Electron does not tell the browser process which certificate a page came with, so every tab whose page is on a host with such an exception in its session has `certificateException` set in its `TabView`, and the address bar shows that page, like the warning itself, as not secure; it still does once people turned the warning back on in site information, as such a page may still show. Content that a page embeds from such a host does not change how the address bar shows the page.
- Turning the warning back on ends the exceptions of the host in that session and closes the open connections of the session, which would carry the accepted certificate into the next load without a new check ([ADR 0059](../adr/0059-site-information-with-checked-certificates.md)).
- Every web session has a verify function (`setCertificateVerifyProc`, `app/src/platform/electron/certificate-verify.ts`) that answers `-3` first and at once, so Chromium's own result stands, with Certificate Transparency. It never accepts or refuses a certificate itself; it only hands what Chromium checked to the log of site information (`certificate-log.ts`), which keeps a summary of the newest certificate that Chromium trusted and of the newest one that it refused for each host, apart, for at most 256 hosts per session and never across sessions, so the certificate of a page shows in site information. Chromium names the host of a check but not its port, so a secure page shows only a certificate that Chromium trusted for its host, never a refused one of another port. Whether the root is one that the system trusts by default is kept only when Chromium trusted the chain. What the log, the exceptions for certificates and HTTPS-First keep for the private session goes once the last private window closed, as Electron keeps every session object until the browser quits.

### Fuses

Electron fuses will be set through electron-builder's `electronFuses` option and checked in the package smoke test:

| Fuse                                    | Value   | Effect                                                        |
| --------------------------------------- | ------- | ------------------------------------------------------------- |
| `runAsNode`                             | `false` | The binary cannot be started as a plain Node.js runtime.      |
| `enableCookieEncryption`                | `true`  | The cookie store is encrypted at rest with an OS-managed key. |
| `enableNodeOptionsEnvironmentVariable`  | `false` | `NODE_OPTIONS` is ignored.                                    |
| `enableNodeCliInspectArguments`         | `false` | `--inspect` and related debugging flags are ignored.          |
| `enableEmbeddedAsarIntegrityValidation` | `true`  | The app archive is validated against its embedded hash.       |
| `onlyLoadAppFromAsar`                   | `true`  | The app code is loaded only from the archive.                 |
| `grantFileProtocolExtraPrivileges`      | `false` | `file://` pages get no extra privileges.                      |

- Cookie encryption is enabled from the first release, because turning it on is a one-way change.
- Chromium's switches `--remote-debugging-port`, `--remote-debugging-pipe`, `--ignore-certificate-errors` and `--ignore-certificate-errors-spki-list` stay open in the shipped package, but the policies that they would go round take them away: `DeveloperToolsAvailability` `2` and `SSLErrorOverrideAllowed` `false` ([enterprise](enterprise.md#implementation-status)). A process with an open Node inspector, which only the test build allows, keeps them.
- End-to-end tests need the `enableNodeCliInspectArguments` fuse, so they will run on a test build that differs from the shipped package in that one fuse only. The shipped package will be verified by its built-in self-test (`--smoke-test`) and by reading back its fuses (see [testing](testing.md)).

## Process isolation

- Site isolation stays on.
- Web content runs in sandboxed tab views; the browser UI runs in separate shell and overlay views (see [overview](overview.md)).
- Isolated workspaces get their own partition (`persist:ws-<id>`), which gets every protection of the web sessions, such as the content blocker, the permission handler and the refusal of `app://`, as each session that Electron makes passes `protectWebSession`; what a page opens stays in its partition. Private windows use an in-memory partition (see [data](data.md)).
- Data access and hashing run in a `utilityProcess`, not in the browser process.
- Every IPC message will be checked for its sender, the sender's capability, its schema and a rate limit (see [IPC](ipc.md)).

## Network security

### HTTPS-First

Chromium's HTTPS upgrades are not available in Electron (as of October 2026), so Astela implements HTTPS-First itself (from 0.1.0-beta.5):

- After the addresses that the policies `URLBlocklist` and `URLAllowlist` block, which the pipeline asks first ([enterprise](enterprise.md#implementation-status)), the `RequestPipeline` sends a page's navigation to an `http://` address to its `https://` address. It changes only main frames; Chromium itself upgrades mixed content in pages.
- When the secure address does not load, or redirects back to the insecure one, the tab shows a warning in place of the page. **Continue** allows the host's insecure address for the rest of the session, in the session of that page only, so private windows keep their own exceptions, until people choose **Use a secure connection again** in site information (`HttpsFirst.revoke`, [ADR 0059](../adr/0059-site-information-with-checked-certificates.md)).
- Addresses with a port, IP addresses, names without a dot and names of local networks (`.local`, `.localhost`, `.internal`, `.lan`, `.home.arpa`, `.test`, `.example`, `.invalid`) keep their address, as do the hosts of the `HttpAllowlist` policy.
- HTTPS-First is on by default; the setting `privacy.httpsFirst` and the `HttpsOnlyMode` policy turn it off.

There is one mode: Chromium's HTTPS upgrades that fall back without a warning are not offered.

### Page icons

Electron only reports the addresses of a page's icons, so the browser process loads the icons that the tabs show itself (`app/src/platform/electron/favicons.ts`), in the session of the page:

- The request goes like an image of the page: with the referrer that pages send by default (`strict-origin-when-cross-origin`), with `Sec-Fetch-Dest: image` and, to `https://` and the local host, with the client hints of the page's requests. The `RequestPipeline` therefore sees an image request of the page, and the content blocker applies its rules for images, third parties and domains to it. The request carries no cookies.
- An `https://` page gets no icon from an `http://` address.
- Reading stops as soon as an icon is larger than 100 KB, also when the server declares no size or the size of a compressed body. A tab loads one icon at a time: a newer icon of its page, or another page, stops the load that runs.
- Each session keeps icons of its own and remembers which addresses it loaded for each origin of a page, so that a site cannot tell from a request that does not come that the icon was shown in another session or on another site. The icons of private windows go when the last private window closes. An address whose icon could not be loaded is asked for again after a minute.
- The shell of a window keeps the icons of its current tabs only.

What the request pipeline cannot do for icons: the network stack follows the redirects of an icon, also from `https://` to `http://`, and it drops the referrer on such a redirect, so the content blocker sees no page for that step. A blocked icon does not count on the shield, because its request belongs to no tab. The browser process does not know the referrer policy of a page, so its icons always get the default one.

### DNS over HTTPS

Contrary to its documentation, Electron starts with DNS over HTTPS turned off (as of October 2026). Astela therefore calls `configureHostResolver` itself when it starts and whenever the settings change (from 0.1.0-beta.5):

- Default: `automatic` mode without a list, so Chromium uses DNS over HTTPS where the system's provider offers it and falls back to plain DNS elsewhere.
- The setting `network.secureDns` and the `DnsOverHttpsMode` policy switch to `off` or `secure`; `network.secureDnsTemplates` and `DnsOverHttpsTemplates` name the services (see [enterprise](enterprise.md)). `secure` without a service falls back to `automatic`, so names never stop resolving for want of a service.
- Both policies are sensitive: a policy of the user could send every look-up to another server, so only machine-wide mandatory sources count.

### Malware and phishing protection

Safe Browsing is not available in Electron (as of October 2026). In M2, Astela will block main-frame navigations to known malicious sites with signed lists and show an interstitial instead. The planned sources are the uBlock Origin badware list, URLhaus (CC0) and phishing-filter (CC BY-SA 4.0).

## User agent

- Astela will remove the app and Electron tokens from the user agent string through `app.userAgentFallback`. The User-Agent Client Hints brand stays "Chromium".
- Google account sign-in (`accounts.google.com`) can reject Electron-based browsers (as of October 2026), so the design includes a user agent override for that host behind a feature flag.
- The override and Google account sign-in will be checked manually after every Electron major upgrade, as part of the [maintainer workflow](../maintainers/WORKFLOW.md).

## Web platform API inventory

An early M1 spike produced an inventory of web platform APIs exposed by the embedded Chromium, measured in the packaged build. Capabilities that depend on Google services are unavailable, because Electron includes neither those services nor Chromium's component updater; the [validation results](validation.md#web-platform-api-inventory) list the details. If a later Electron version exposes an unexpected working capability, the repository owner will decide whether and how to disable it.

## Supply chain

- **Releases:** immutable releases, artifact attestations (`actions/attest`) and a CycloneDX SBOM for every release.
- **Signatures:** `SHA256SUMS` with an Ed25519 signature; GPG for the Linux repositories; operating system code signing once certificates are available (see [updates](updates.md)).
- **Actions:** pinned by commit SHA, enforced with `sha_pinning_required`.
- **Scanners:** CodeQL, osv-scanner, dependency-review, zizmor (blocking), OpenSSF Scorecard and secret scanning with push protection.
- **Dependencies:** pnpm `allowBuilds` limits install scripts to an allowlist; a license check enforces an allowlist of dependency licenses; every new dependency needs a stated reason.
- **Tests:** dedicated security tests will check the `webPreferences` of every created `WebContents`, the fuse state of the packaged binary, the CSP of `app://` pages and the navigation locks of the shell.

### Secrets

- Signing keys (Ed25519, GPG and code signing) and the publishing token are stored only as secrets of the `release` environment, which only `main` may use.
- Branch and pull request workflows never see these secrets, not even through modified workflow code. Pull requests from owner branches are opened in two stages through `workflow_run`, and the token used for that lives in the `automation` environment, also restricted to `main`.
- No private key is ever stored in the repository. The repository owner keeps an encrypted offline backup.

The [maintainer workflow](../maintainers/WORKFLOW.md) describes the environments and the release process.

## Security response times

| Event                                | Target                                                             |
| ------------------------------------ | ------------------------------------------------------------------ |
| Security fix in Electron or Chromium | Patch release within 72 hours; target 24 hours for critical issues |
| New Electron major version           | Upgrade within two to four weeks                                   |

- Astela follows the latest stable Electron major. Electron publishes a new major every 8 weeks, supports the latest three majors and ships patch releases two to three times a week per supported line (as of October 2026).
- The daily `freshness.yml` workflow turns red when a newer Electron patch release exists than the one the app uses (`tools/ci/electron-freshness.ts`), and reports a newer major version. It raises an alarm without opening automated pull requests; maintainers then update. Known vulnerabilities in dependencies are reported by Dependabot alerts.
- A weekly CI job will build against the next Electron beta to surface breaking changes early.
- pnpm's `minimumReleaseAge` setting (default 1 day, as of October 2026) would delay urgent Electron patches; an Electron security patch is exempted by its exact version, as the [maintainer workflow](../maintainers/WORKFLOW.md) describes.
- Fully automatic Windows signing within the 24-hour target requires Azure Artifact Signing or an OV certificate (see [updates](updates.md)).

## Documented limits

- The root certificate store, CRLSet and Certificate Transparency data are updated only through Electron updates. This is why the response times above matter.
- There is no ASAR integrity validation on Linux (as of October 2026); package signatures protect the installation there.
- WebAuthn on Linux and macOS has no PIN entry, no sign-in with a phone (hybrid, QR code) and no passkeys of macOS itself; security keys that people only touch work, with the question of the browser ([security keys and passkeys](#security-keys-and-passkeys)). Windows uses the dialog of its own system, with Windows Hello.
- Safe Browsing is unavailable; list-based protection follows in M2.
- AppImage sandbox restrictions on Ubuntu 24.04 and later, and the limits of rollback, are described in [updates](updates.md).

## Privacy

### No telemetry

- Astela collects no telemetry and uploads no crash reports.
- `crashReporter` is used locally only. Crash dumps will be visible on `app://diagnostics`, and users can share them manually.
- An automated test will capture network traffic during 60 seconds of idle time after start and expect no connections other than the allowlisted ones (the update feed check after 30–60 seconds).

### Outbound connections

Every outbound connection will be documented on a "Network connections" documentation page and on `app://diagnostics`, and each one can be redirected or disabled by policy:

| Connection                                                 | Notes                                                                                                                                                                                                                  |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Update feed (GitHub Pages) and downloads (GitHub Releases) | Controlled with `UpdatePolicy` and `UpdateURL` (see [updates](updates.md)).                                                                                                                                            |
| Filter list feed                                           | From M2, for the content blocker.                                                                                                                                                                                      |
| Spellchecker dictionaries                                  | None in M1: on Windows and Linux the spellchecker is off and has no languages, so it loads no dictionary; macOS uses its own. From M2, dictionaries come from GitHub Pages via `setSpellCheckerDictionaryDownloadURL`. |
| Search suggestions                                         | Opt-in.                                                                                                                                                                                                                |

GitHub and GitHub Pages see the IP address during update checks. The privacy statement on the website will say exactly that, and that Astela itself collects nothing.

### Security keys and passkeys

Electron 45 shows nothing while a site waits for a security key on Linux and macOS, cannot ask for a PIN and cancels a sign-in with a passkey when nobody chooses its account; Chromium would let such a request wait at least three minutes. On those systems the frame preload wraps `navigator.credentials.create()` and `get()` in the page's own world, with `contextBridge.executeInMainWorld` and a `Proxy` that keeps their name, length and native text (`app/src/preload/page-world.ts`). Only requests with `publicKey` are wrapped, and not those with `mediation` `conditional` or `immediate`, nor one that comes while a wrapped request of the document waits, which Chromium refuses at once, so that a page that asks in a loop reports one request; a wrapped request gets a signal of its own next to the site's, ends with `NotAllowedError` at the site's timeout or when the browser cancels it, and reports its start and end with `webauthn.request`. The browser process takes the site from `event.senderFrame`, never from the page, and asks in the overlay of the tab's window while the tab shows (`app/src/main/webauthn-prompt.ts`); Cancel sends `webauthn.cancel` to that frame. It keeps one question per frame and at most eight per page, and ignores further reports, so that no page can make the browser process do more work than that. The sessions of web content choose the account of a key that holds one for the site, and let the person choose among several (`select-webauthn-account`); the choice belongs to the frame's request and ends with it, also when the site's timeout ends the request. Windows keeps the dialog of `webauthn.dll`. PIN entry, sign-in with a phone and the passkeys of macOS need Electron to support them ([ADR 0064](../adr/0064-web-features-that-electron-shows-no-ui-for.md)).

### Geolocation

- Astela ships no `GOOGLE_API_KEY`.
- Windows and macOS use the operating system's location provider.
- On Linux, Chromium in Electron 45 asks only Google's network location service, without a key, which answers with an error and on a desktop with NetworkManager would also get the nearby Wi-Fi networks. Its provider for the XDG desktop portal is built in but ends the browser at the first request, because it calls the session bus from a thread that does not own it. So the browser refuses the location on Linux at once, from requests and checks, without a question and without a request to Google; sites get `PERMISSION_DENIED`. A `GOOGLE_API_KEY` in the environment of the browser turns the question back on.

### Data protection

- Cookies will be encrypted at rest through the `enableCookieEncryption` fuse.
- The WebRTC IP handling policy is `default_public_interface_only`.
- Referrers will be trimmed.
- Secrets are kept in the operating system's key store (see [data](data.md)).
- The browser's own files in the profile, such as the session, the settings, the logs and `profile.db`, are readable by the user alone (`0600`, folders `0700`), as Chromium's, also when the profile folder itself is open to others; those that an older version left readable by others lose these rights at the next start. Downloads, files that people save and the report of the self-test keep the modes of their system ([data](data.md#writing-safely)).
- The session keeps the page states of the tabs, so the values of form fields reach `session.json`, as in Chromium; Chromium leaves password fields out of them, private windows are never saved, and clearing the whole history clears the back and forward lists of the tabs and of the session, in `session.json` and in its backup `session.json.bak` ([data](data.md#implementation-status)).
- Third-party cookies are blocked by default, by Chromium's own blocking from the start of the browser; the request pipeline and a script in the frames of other sites cover the time until a restart ([ADR 0044](../adr/0044-third-party-cookies-blocked-by-chromium.md)).

### Later privacy features

| Feature                                          | Milestone |
| ------------------------------------------------ | --------- |
| Strict HTTPS-only mode                           | M2        |
| Global Privacy Control (GPC) header              | M2        |
| Removal of tracking parameters                   | M2        |
| Ad and tracker blocking with signed filter lists | M2        |
| Malware and phishing lists with an interstitial  | M2        |
| Encrypted password vault                         | M3        |

The [roadmap](../roadmap.md) lists the milestones.

## Implementation status

The security baseline is implemented in `app/src/platform/electron/` and `app/electron-builder.config.mjs` and checked by end-to-end and package smoke tests:

- Every view runs sandboxed with context isolation and without Node integration; tabs have only the frame preload, which exposes nothing to the page and sends the messages that [IPC](ipc.md#the-frame-preload) lists.
- Web sessions ask before a site uses the camera, the microphone, the location, notifications or the clipboard, and share a screen or a window only after the user picked it; the sessions of the browser's own pages refuse every permission, and every session denies device access.
- `<webview>` is never attached; pages cannot open free windows: what a script opens becomes a tab or a popup window of the browser and keeps its opener ([ADR 0040](../adr/0040-tabs-and-popups-that-keep-their-opener.md)). What Electron cannot place, such as a window of Document Picture-in-Picture with the disposition `other`, is refused (`placedDisposition`, [ADR 0057](../adr/0057-reader-view-and-picture-in-picture-in-isolated-worlds.md)); the browser also turns Blink's features `DocumentPictureInPictureAPI` and `PushMessaging` off before the first page starts, so sites see both as missing, as the browser has no such windows and no push service. Pages play sound only after people used them (`autoplayPolicy: 'document-user-activation-required'`, as in Chrome), also pages that a page opens, which Electron would not give the preference of their opener: the window guard gives it to them as they are made, and the view that takes such a page over names the preferences of a web view, as Electron would otherwise reset them to its defaults, which play sound at once, the next time Chromium hands the page its preferences anew, as for a change of the theme. A script can open only an http or https URL, or `about:blank`, which it fills itself, and a tab opened from the context menu only an http or https URL; the browser's own pages open nothing. Electron runs no pop-up blocker and passes no user gesture to the handler, so the browser process notes the input of each web page itself, as Chromium's transient activation: a press of the mouse in any frame (`before-mouse-event`), a key that reached the page and that no shortcut of the browser took, other than Escape and the modifier keys, a touch or a tap in the top frame (`input-event`), and a click that a frame reports while Blink counts it as an activation, such as that of a screen reader (`page.activation` of the frame preload, which a page cannot send without an input of a person). A page may open a window within five seconds of such an input, and the window uses it up; a new document of the page starts without one, and the filter lists come first. What else a page opens does not open and is listed at the chip of the pop-up blocker, from which people open it in a tab or allow the site (`popups` in `permissions.sites`, which no site can ask for and no check of Chromium reads). The input counts for the whole page, not per frame. A popup shows only its page, so what it would open in a tab opens in a regular window of its kind and workspace, which the session keeps ([ADR 0061](../adr/0061-pop-up-blocker-and-compact-popups.md)).
- Private windows load web pages in a session in memory of their own, with the same guards, pipeline and content blocker; its data is deleted after the last private window closed ([ADR 0041](../adr/0041-private-windows-with-a-session-in-memory.md)).
- The shell and internal pages cannot leave their `app://` origin; web content can neither navigate to `app://` nor load it, because web sessions answer such requests with 403.
- Restored histories bring back only entries of the kind of their view, and page states only as base64 text within their limits ([ADR 0053](../adr/0053-sleeping-tabs-and-an-exact-session.md)).
- Web pages cannot move the window with regions of `app-region`: the frame preload gives every web document that it runs in a user style sheet against them, and the browser process gives it to the first document of a page that a script opened, which runs no preload while an address that the script gave has not loaded, and to every document of a tab once it is parsed ([ADR 0048](../adr/0048-title-bar-drawn-by-the-browser.md)).
- The reader view reads a page only in the isolated world 1002, with a time limit, and the browser process checks what it read against the schema of an article, with limits on its size and nesting, and with only addresses of http and https, anchors in the article and small pictures of `data:`. Its document is a `data:` page that the browser writes with every text escaped, in a sandboxed view of the page's session without Node integration; its own Content Security Policy, its first element, allows no script, frame, form or base address, and pictures only from https, `data:` and, for a page of http, from http, with `upgrade-insecure-requests` for a page of https. Its links are checked again before they open in the tab or a new tab, the content blocker gives it no rules and judges the requests of its pictures by the page under it, and nothing of the article is stored or logged ([ADR 0057](../adr/0057-reader-view-and-picture-in-picture-in-isolated-worlds.md)).
- Picture in picture runs its media script in world 1002 of the main frame, and in a frame of another site in that frame's own world, as Electron gives frames no isolated worlds; such a frame can see the script and change its report, but the browser process checks every report against `MediaReportSchema`, passes no data of the browser into the page and only the request that it makes, and logs only the names of errors. Only the frame of the chosen video gets an activation, for a click on the browser's own button or menu, at once and only in the document that the browser chose: the runner refuses a call while the main frame loads or once the frame shows another address, as Electron would run a call that waited in whatever page has loaded by then and grant that page the activation, and the media script checks the address again. A request that shows a video has a deadline of 3 s. The scripts of the frame could use the activation for about 5 s, as after a click into the frame, and the rules for popups still apply ([ADR 0057](../adr/0057-reader-view-and-picture-in-picture-in-isolated-worlds.md)).
- All `app://` pages carry the strict Content Security Policy with Trusted Types.
- Client certificates are never selected automatically.
- The user agent is Chrome's reduced one: it carries neither the app nor the Electron token, also not with the version of a beta, and names Chromium with its major version only (`Chrome/156.0.0.0`); the full version stays in `navigator.userAgentData`. Blink sends the low-entropy client hints `sec-ch-ua`, `sec-ch-ua-mobile` and `sec-ch-ua-platform` with the requests of a page, but Electron leaves them out of navigations, so the request pipeline gives the requests of documents and frames to `https://` and the local host the same hints, first, as Chromium sends them, and takes them away again after a redirect to an address that is not trustworthy, such as from `https://` to `http://`; an end-to-end test compares them with those of an image of the page. High-entropy hints that a site asks for with `Accept-CH` are not sent.
- Spellchecking is off on Windows and Linux. Switching it off alone would still download the dictionary of the system's language for every session, so each session also gets an empty list of languages in the task that made it; an end-to-end test reads the net log of a start with a private window and finds no download of a dictionary.
- Every package sets the fuses listed above; the package smoke test reads them back from the installed binary.
- The [content blocker](../user/content-blocker.md) cancels requests of web pages that the default lists of uBlock Origin name, including the Badware risks list and the Online Malicious URL Blocklist ([ADR 0027](../adr/0027-blocker-with-the-default-lists-of-ublock-origin.md)). Its data is built in CI from the lists and from scriptlet sources whose hashes are recorded in the repository, and ships with the package; the browser downloads no lists. A frame preload hides elements, applies procedural rules and runs scriptlets in the frames of web pages, apart from the documents that Electron gives no preload ([IPC](ipc.md#the-frame-preload), [ADR 0028](../adr/0028-content-blocker-rules-through-a-frame-preload.md), [ADR 0033](../adr/0033-procedural-and-popup-filters-and-exceptions-per-domain.md)), and popups that the lists name do not open. The shield in the toolbar counts the blocked requests of the document on screen: each request counts for the document of the main frame of its frame, named by its process and routing id, so the requests that a new document makes before the browser sees it commit count for it once it commits, those of a frame that left the frame tree, such as the beacons of a page's unload handlers, count for no page, and a download or a stop, which commit no document, leave the count; it turns the blocker off for a site's registrable domain (`contentBlocker.allowedSites`); the decision for a request depends on the site of the page it belongs to.

Not implemented yet: the warning page for malware and phishing sites, the signed filter feed, and the web platform API inventory in CI.
