# 0028. Content blocker rules through a frame preload

## Status

Accepted. [ADR 0031](0031-scriptlets-in-their-own-scope-and-world.md) refines how scriptlets run and how hiding rules are inserted. [ADR 0033](0033-procedural-and-popup-filters-and-exceptions-per-domain.md) adds the procedural rules. [ADR 0064](0064-web-features-that-electron-shows-no-ui-for.md) lets the frame preload also wrap requests for security keys and protected media in the page's own world and report them. [ADR 0065](0065-keyboard-focus-between-the-toolbar-and-the-page.md) lets the frame preload of the top frame report when Tab leaves the page.

As of December 2026, the decision is built as written, with these changes since: the frame preload has a second synchronous channel, `page.prompt`, for the page's own `prompt()` ([ADR 0060](0060-page-dialogs-and-leave-questions-in-the-tab.md)), so `blocker.frame` is no longer the only one; it also puts `prompt()` and wrappers for protected playback and security keys into the page's own world with `contextBridge.executeInMainWorld`, and sends `page.activation` ([ADR 0061](0061-pop-up-blocker-and-compact-popups.md)), `media.protected`, `webauthn.request` and `page.tabOut`; and, only while Chromium does not block third-party cookies itself, which by default it does from the start ([ADR 0044](0044-third-party-cookies-blocked-by-chromium.md)), the answer of `blocker.frame` also tells an embedded frame of another site that it finds no cookies. One point differs from the wording below: the frame preload does not run in every web frame. Electron runs no preload in some documents, such as an iframe that keeps its initial `about:blank` document, which a script of the page can fill, and the first, empty document of a page that a script opened with an address, before the address loads, so the hiding rules and the scriptlets do not reach those documents ([ADR 0044](0044-third-party-cookies-blocked-by-chromium.md), [ADR 0048](0048-title-bar-drawn-by-the-browser.md), [ADR 0060](0060-page-dialogs-and-leave-questions-in-the-tab.md)). The channels are listed in [IPC](../architecture/ipc.md#the-frame-preload).

## Date

2026-11-01

## Context

Network rules cannot remove what a page draws from its own domain, and many filters of uBlock Origin's lists are element hiding rules and scriptlets ([ADR 0027](0027-blocker-with-the-default-lists-of-ublock-origin.md)). A scriptlet only works if it runs before the page's own scripts, in the page's world, in every frame of the page.

[ADR 0018](0018-content-blocker-engine.md) planned a frame preload that receives its rules over a validated IPC contract, and [ADR 0007](0007-ipc-contracts-and-validation.md) allows no synchronous IPC and no IPC from web content. Spike S1 on 2026-11-01 (Electron 45.2.1) showed that a frame preload registered with `session.registerPreloadScript({ type: 'frame' })` runs in top frames and cross-origin iframes when `nodeIntegrationInSubFrames` is set; that `ipcRenderer.sendSync` took 0.1 to 0.8 ms; and that `webFrame.executeJavaScript` from the preload runs before the first inline script of the page. An asynchronous request returns too late for that.

## Decision

- **Frame preload:** `app/src/preload/frame.ts` is registered on every web session and runs in every web frame, sandboxed, with context isolation and without Node. Web views set `nodeIntegrationInSubFrames` only so that it runs in iframes. It exposes no object and no channel to the page; what it installs in the page's own world is listed in the status above.
- **One synchronous call per frame:** when a frame starts, the preload sends `blocker.frame` with `sendSync` and receives the hiding rules of the frame's address as a style sheet and its scriptlets. It inserts the style sheet with `webFrame.insertCSS` and runs the scriptlets with `webFrame.executeJavaScript` in the page's world. Together with `page.prompt` ([ADR 0060](0060-page-dialogs-and-leave-questions-in-the-tab.md)), this is one of the two synchronous channels in Astela; both are sent by the frame preload, because a script of the page waits for the answer. When a page starts before the engine has loaded, the frame waits for it for at most one second, so that the rules apply before the page's scripts run (this record first said that nothing waits).
- **Rules for the page's elements:** after the document is parsed, and for elements added later, the preload reports classes, ids and link targets once each through `blocker.elements` (`invoke`) and inserts the generic hiding rules that match them.
- **Validation:** both channels answer only frames of web sessions, read the frame's address from the frame itself instead of the message, and accept at most 1,000 short strings per list. They return only rules from the filter lists, and nothing when the blocker is off.
- **Extended selectors** (procedural rules such as `:has-text`) were not applied at first; [ADR 0033](0033-procedural-and-popup-filters-and-exceptions-per-domain.md) adds them.

This record is an exception to ADR 0007 for these two channels; ADR 0060 adds `page.prompt` to the exception.

## Consequences

Positive:

- Element hiding and scriptlets work in every frame, as in uBlock Origin, and scriptlets win the race against the page's scripts.
- Web content still cannot reach any channel of the browser's own UI; the two blocker channels give out public filter data at most.

Negative:

- Each web frame start waits for one synchronous message, well under a millisecond in the spike.
- Procedural rules of the lists had no effect until [ADR 0033](0033-procedural-and-popup-filters-and-exceptions-per-domain.md).

## Alternatives considered

- **Asynchronous rules only:** scriptlets would often run after the page's scripts and fail.
- **Injecting from the browser process after navigation:** `executeJavaScript` from the browser process arrives after the page has started.
- **Rules in the preload's command line:** the rules depend on each frame's address, which is not known when the view is created.
