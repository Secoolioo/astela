# 0073. Saved passwords in sign-in forms and the question to save

## Status

Accepted. Builds on [ADR 0072](0072-password-vault-with-a-key-from-the-system.md), the vault, and on [ADR 0028](0028-content-blocker-rules-through-a-frame-preload.md), [ADR 0034](0034-overlay-view-for-popovers-and-prompts.md) and [ADR 0047](0047-address-suggestions-in-a-part-of-the-overlay.md).

## Date

2026-12-08

## Context

ADR 0072 built the vault, its management on the settings page and an interface for the second part of the password manager: the question to save a password after a sign-in, and the saved passwords in sign-in forms, as Chrome has them. The facts that this part meets:

- Electron has none of Chromium's password manager: no detection of sign-in forms, no question and no filling. A web page has no preload but the frame preload, which runs in an isolated world in every frame of every page of a web session (ADR 0028); the page cannot see it, but its events and its fields are the page's, and its scripts can make events.
- The renderer of a web page is not trusted. A frame's message to the browser process says nothing true about its site; `event.senderFrame` names the frame that sent it, while that frame's document is still there.
- The overlay already shows lists below a field without taking the focus from it, the suggestions of the address bar (ADR 0047), and questions over the page of a tab, such as those of sites for permissions (ADR 0034). Native menus are not used for the browser's lists (ADR 0050).
- The start path of the browser process is within 2 KB of its budget of 153,600 bytes, and the frame preload, with its budget of 20 KiB, runs in every frame, also of pages without a form.

## Decision

- **Sign-in forms.** The frame preload watches the frame with listeners of the window that look at the kind of an event first, so a page without a sign-in form pays a few comparisons. A sign-in form is the first password field of a form, or of a document or shadow root outside forms, with the last text, email or telephone field before it as its user name field. Only events of the person count (`isTrusted`): a script of the page can neither open the list nor report a password, and the preload exposes nothing to the page.
- **The question to save.** Once the person typed into a password field and then sent its form, pressed Enter in a field of it or clicked a button, the preload sends `passwords.submit` with the user name and the password as the page leaves (`beforeunload`), or as the password field leaves the page or hides within 10 seconds, as a page that signs in without leaving does. The browser process takes the site from the sending frame as the report arrives, before the next page is there; the frame and every frame around it must have the same origin of `http` or `https`. Nothing is asked in a private window, for an empty password, while the setting `passwords.offerToSave` is off or its policy `PasswordManagerEnabled` forbids new passwords, and without a key store. An entry of the vault with the same origin, user name and password is only counted as used; one with the same origin and user name asks **Update the password for** the site, any other login **Save the password for** the site. The question shows over the page of the active tab like the questions of sites: the user name in a field that can be changed, the password hidden, and **Not now** and **Save** or **Update**, which work after half a second as the other questions do. The password stays in the browser process with the question and never reaches the overlay; a question that closes without an answer forgets it. A question for a tab that does not show, or while the overlay shows something that a question does not replace, is not asked.
- **Filling.** Nothing is filled when a page loads. A click into the user name or the password field of a sign-in form, or the Down arrow key in one, sends `passwords.field` with the field's rectangle in the CSS pixels of the top frame and whether the keyboard asked. The browser process lists the saved accounts of exactly the frame's origin, while the frame and every frame around it have that origin: an entry for `https` is never offered to `http`, nor to another host or port, and a frame of the site in a page of another site, or of another site in a page of the site, gets nothing. The list is the part of the overlay below the field that the address suggestions use. It holds user names only, at most 100, the most recently used first, and does not take the focus; the Down arrow key gives it the focus, where the arrow keys and Enter choose. Escape, the field losing the focus, a scroll of the page and a new document close it. When the person chooses an account, the browser process opens the entry, checks that the frame still has its origin, and sends `passwords.fill` with the user name and the password to that frame alone, which fills the form of the field that asked and tells its scripts with `input` and `change` events. Then the entry counts as used, except in a private window, which fills but never writes to the vault.
- **Contracts.** `passwords.field` takes a rectangle whose numbers lie within 100,000, or `null`; `passwords.submit` a user name of at most 1024 characters and a password of 1 to 1024. Both are strict objects, so a message that names a site is refused, and both are checked with valibot as they arrive (`app/src/shared/ipc/password-filling-contracts.ts`). The overlay asks `overlay.choosePasswordAccount` with the place of the chosen account, which counts only for the list that the sending page shows, and `overlay.answerSavePassword` with the number of the question, the answer and the user name, which counts only for the question that it names.
- **Loading.** The code loads with the first field or password that a page of a tab reports (`app/src/main/password-filling.ts`), and the vault with it (`app/src/main/password-vault.ts`, which the settings page shares). The start path grows by 74 bytes, for the data service that the code for web pages gets and for the sizes of the densities, with which the browser process makes the list as high as the overlay's style sheet makes its rows. The frame preload grows by 2.6 KB, to 18.6 KB.

## Consequences

Positive:

- A password leaves the browser process only for the frame whose field asked, after the person chose its account there; the overlay never gets a password, and no page gets one by loading or by a script.
- A page of another site cannot have the person fill the sign-in of a site in a frame of its own, and the site of a question is always the one of the frame that sent the form.
- Pages without sign-in forms load no code and send no message; the start path stays within its budget.

Negative:

- **Never for this site** is left out: it needs a list of sites that is kept, which would have to be sealed like the entries, and a place in the settings to remove sites from it. **Not now** asks again at the next sign-in.
- The browser does not check that the sign-in went through, as Chrome does when the form does not come back; a wrong password can be offered to save, which **Not now** declines.
- The question cannot show the password, and the list does not narrow to what was typed, follow the field when the page scrolls, or offer to generate a password. The `autocomplete` attributes of fields are not read, so a form for a new account may be offered the saved accounts.
- Sign-ins that ask for the user name and the password on two pages, sign-ins in a frame of another site, such as some single sign-on pages, and pages that sign in without leaving and keep the password field get no question, or a question without a user name.
- A question that comes while another question shows, or for a tab in the background, is not asked later.

## Alternatives considered

- **Filling on load, as Chrome does for a single account:** a page, or a form that the person never sees, could read the password without anything that the person did.
- **The list in the page, drawn by the frame preload:** the passwords or at least the user names would be in the renderer before a choice, and the page could cover or read what it draws, as the preload's elements are part of the page's document.
- **A native menu for the list:** the browser's lists are in the overlay (ADR 0050), and a native menu takes the focus from the field.
- **The site from the message, or from the address of the page:** a renderer that is taken over could name any site; only the sending frame is the browser's knowledge.
- **Filling frames of the site in pages of other sites, as Chrome does:** the page around the frame can cover it and lead the person to fill it, and the address bar shows the page's site, not the frame's.
- **Reporting the password on `pagehide` or `unload`:** by then the browser process may already have the next document for the frame, so the report could name the wrong site.
- **Waiting with a question until the overlay is free:** more state for a question that the person would see out of place.
