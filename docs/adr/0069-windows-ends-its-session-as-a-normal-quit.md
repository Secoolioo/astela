# 0069. Windows ends its session as a normal quit

## Status

Accepted. Amends [ADR 0053](0053-sleeping-tabs-and-an-exact-session.md), where a sign-out or a shutdown of Windows counted as a crash. Built in the fixes of 0.1.0-beta.8.

## Date

2026-12-08

## Context

Windows ends its session, at a sign-out, a restart or a shutdown, by asking each program's windows whether it may (`WM_QUERYENDSESSION`, Electron's `query-session-end`) and then telling them that it ends (`WM_ENDSESSION`, `session-end`). It does not ask the browser to quit: Electron emits no `before-quit`, and Windows may end the process as soon as the windows have answered the second message. The browser saved nothing then. The settings of the last moments, the session since its last timed write, the storage of web pages and their cookies, which Chromium writes to the disk in batches, were lost, and the marker of a running browser (`session.json.running`) made the next start restore the session as after a crash, also for people who start with a new tab page. Chrome writes its data as the session ends and does not treat the next start as one after a crash.

## Decision

- **As Windows asks:** the browser starts the writes of a quit: the settings, the session with the page states of now, and the storage and the cookies of web pages. It keeps the marker, as people or another program may still cancel the end of the session, and it does not hold the session up.
- **As the session ends:** the browser writes the session at once, with the calls of Node.js that finish before they return, and removes the marker, so that the next start follows the setting **Open**. A write of the session that is still on its way writes the file instead, as two writes of the same file at once would mix; a session larger than the budget of its page states, which needs code that loads first, keeps the file of the last write. When the write fails, the marker stays.
- **As Restart Manager asks the browser to close,** as for an installer that replaces files that the browser uses, it sends the same messages with the reason `close-app`, but the session of Windows goes on, and so does the browser: it starts the writes as Windows asks, and keeps the marker as the second message comes, so that a crash later in the run still counts as one.
- `WindowManager` tells the browser of both messages (`onSessionEnd`), of the second only when the session ends; `saveForSessionEnd` in `app/src/main/shutdown.ts` shares the writes of a quit, and `JsonFileSessionStore.endNow` writes at once.

## Consequences

- After a sign-out or a shutdown, the cookies, the storage of web pages, the settings and the session are those of the moment the session ended, and the next start follows the setting **Open**, as after a normal quit.
- A shutdown that Windows forces without asking, and a program that ends the browser, still count as a crash; so does an end of the browser that Restart Manager forces after it asked the browser to close.
- On macOS and Linux, the system asks the browser to quit, which writes everything as before.

## Alternatives considered

- **Holding the end of the session up** (`event.preventDefault()` on `query-session-end`) until every write is done: Windows then shows that the browser keeps it from shutting down, and quits nothing until people decide.
- **Quitting as Windows asks:** the browser would be gone also when the end of the session is cancelled.
