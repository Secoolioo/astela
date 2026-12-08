# 0070. Links to other programs ask first

## Status

Accepted. Extends [ADR 0038](0038-site-permissions-asked-in-the-overlay.md) and [ADR 0061](0061-pop-up-blocker-and-compact-popups.md): the questions of sites in the overlay, and the input of a person that lets a page open a window, also decide about a link to another program.

## Date

2026-12-08

## Context

A link with a scheme that the browser does not show, such as `mailto:`, `tel:`, `sms:` or `webcal:`, is handed to the system, which opens the program that people chose for it. Chromium asks Electron for the permission `openExternal` first, and Astela refused it, so such a link did nothing, and a link with `target="_blank"` or `window.open()` to it left the window open handler to deny it silently. Other browsers ask once for each such link, name the site and the kind of program, and open it only after a click on the question.

- The permission request carries the address (`details.externalURL`) but no word about a gesture, as Electron passes none to its handlers; the browser process notes the input of each page itself (ADR 0061).
- A link may come from a frame, also from one without an origin of its own such as `srcdoc` or `about:blank`, whose own address says nothing about who asked, and from a frame of another site, such as an advertisement or a chat widget. Such a frame must not ask in the name of the page that people trust, nor use a click that went to that page. The permission request names the frame only by its address (`details.requestingUrl`), and the top frame in its place when that frame is gone; the window open handler names no frame at all.
- Chromium keeps the spaces of an address whose scheme it does not know, such as `tel:+49 30 1234567`, and Chrome escapes the address before it hands it to the system.
- Opening a program is not harmless: some schemes run code, open files, or start tools of the system.

## Decision

- **The question:** `app/src/main/external-link-prompt.ts` shows, in the overlay of the window of the page, "example.com wants to open an email program" (or a phone app, a messaging app, a calendar program, another program), the address of the link, **Cancel** and **Open**. The overlay content is `externalLink`, answered with `overlay.answerExternalLink`. Nothing is kept: every link asks again. The code loads with the first link.
- **Only after an input:** the link needs the input of a person to the site that asks within five seconds, which it uses up in all frames of the page, as a window that a page opens does (`pageActivations`). A frame of the page's own origin counts any input to the page; a frame of another origin counts only a click that a frame of its origin reported itself (`page.activation`, with the origin of the sending frame), and a link without one uses nothing up, so it cannot take the click that people gave the page. Without an input, nothing opens and nothing is asked. Only the page that the window shows asks.
- **Both ways in:** the permission request `openExternal` still answers `false` to Chromium; the browser process takes its address itself (`hardenSession`). The window open handler takes `target="_blank"` and `window.open()` to such a scheme the same way and denies the window, so no tab or window stays empty.
- **Arming:** **Open** is disabled for the first half second after the question shows, as the buttons of the sign-in prompt and of the questions for permissions are, so a key that is held or the second click of a double click cannot confirm it. **Cancel**, Escape and a click next to the question work at once.
- **On Open,** the browser process calls `shell.openExternal(url)` itself with the escaped address, after it checked that the page is still the one the window shows, at the same address. Closing the question, its tab or its window, or going to another document, opens nothing.
- **The site:** the host of the frame that follows the link, with its port if it is not the usual one, from the frame's origin, as Chrome names the origin that starts the link. For a navigation, that is the frame that started it, which `will-frame-navigate` and, after a redirect, `will-redirect` name as `initiator` before Chromium asks; the browser process notes the last eight such links of each page with that origin, each once and for as long as an input counts, and matches the permission request by its address (`linkOrigin` in `app/src/platform/electron/page-activation.ts`). A window names no frame: it asks in the name of the frame whose click on that link the frame preload reported, with the link's address in `page.activation`, or in the page's name while no frame of another origin is in the page, and otherwise nothing asks. A frame without an address of its own, such as `srcdoc` or `about:blank`, has the origin of the document that made it. A frame without a web origin, such as a sandboxed one, and a top-level page that is no web page ask nothing.
- **The address:** the question shows, and the system gets, the address escaped as Chrome's `EscapeExternalHandlerValue` escapes it: a space, `"`, `<`, `>`, `\`, `^`, `` ` ``, `{`, `|`, `}`, a `%` that starts no escape and every character outside ASCII become the `%` escapes of their UTF-8, so `tel:+49 30 1234567` asks for `tel:+49%2030%201234567`, and nothing can end the address early in the command that starts the program (`externalLinkAddress`). The policies look at the address as Chromium reports it.
- **Which schemes:** a list of schemes that are never offered (`app/src/domain/permissions/external-links.ts`): `javascript`, `vbscript`, `file`, `filesystem`, `data`, `blob`, `app`, `astela-resource`, `about`, `view-source`, `devtools`, the `chrome` family, `http`, `https`, `ws`, `wss`, `ftp`, the tools of Windows that `ms-msdt`, `search-ms` and `search` start, the schemes that Chrome never hands to the system either (`afp`, `disk`, `disks`, `hcp`, `ie.http`, `ms-help`, `nntp`, `res`, `shell`, `vnd.ms.radio`), and the installers and shells of Windows that sites have misused (`ms-appinstaller`, `ms-officecmd`, `ms-cxh`, `ms-cxh-full`). An address with a character of control, or longer than 8,192 characters once escaped, is refused too. Every other scheme is offered, as other browsers do; `mailto`, `tel`/`callto`, `sms`/`smsto`/`mms` and `webcal`/`webcals` have their own words in the question.
- **Policies:** `URLBlocklist` and `URLAllowlist` apply to the address of the link, with the same filters as for pages (`mailto:*` blocks a scheme, `*` blocks all). A blocked link asks nothing and opens nothing.
- **Several questions:** a window shows one question at a time. The same link of a page asks once; up to five others of a window wait and show one after the other, and further links are dropped. While another question of the window shows, such as one for a permission, a link waits until it has closed. A question whose tab is no longer the one the window shows, or whose page went on, is dropped.

## Consequences

- Links to email, phone and calendar programs work, with the question that other browsers show, and a page cannot start a program by itself.
- A scheme that the system does not handle gives the person no answer from the browser, only the question and what the system does with it.
- The list of schemes that are never offered needs care when a new dangerous scheme appears; the policy `URLBlocklist` lets an organization block more.
- A frame of another site asks in its own name, which people may not know; it never borrows the name of the page. A window to another program that a script opens, rather than a link, asks nothing while the page holds a frame of another site, as the browser process cannot tell which frame opened it.

## Alternatives considered

- **A list of the few schemes that are offered:** safer, but it would break the links of programs such as video calls and chat apps, which the link was meant for.
- **Remembering the answer per site, as for permissions:** a site would then start programs without a question after one click; other browsers keep a "always allow" only with a clear way back, which Astela does not offer yet.
- **A second overlay for the question over a notice:** a question that waits for the one before it was enough.
- **The frame from `details.requestingUrl` and `details.isMainFrame`:** Electron names the top frame when the frame that started the navigation is gone, and the address of a frame of `about:blank` does not tell its origin.
- **The referrer of a window:** Chromium sends none from an `https` page to an address such as `mailto:`, so it would name no frame in most cases.
- **Refusing every link of a frame of another site:** Chrome asks for them in the frame's name, and embedded tools, such as those for chat or appointments, use such links.
