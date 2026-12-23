# 0076. Procedural filters through a page script in the world of the scriptlets

## Status

Accepted. Amends [ADR 0018](0018-content-blocker-engine.md) and [ADR 0028](0028-content-blocker-rules-through-a-frame-preload.md) on where procedural filters run: no longer in the frame preload, but in the isolated world of the scriptlets, from a page script that the browser gives only the frames whose rules hold such filters. Replaces the bullet on size of [ADR 0033](0033-procedural-and-popup-filters-and-exceptions-per-domain.md), whose procedural rules work as before, and adds a third page script to those of [ADR 0057](0057-reader-view-and-picture-in-picture-in-isolated-worlds.md), which the frame preload runs instead of the runner of the browser process.

## Date

2026-12-08

## Context

The frame preload runs in every web frame ([ADR 0028](0028-content-blocker-rules-through-a-frame-preload.md)). As a sandboxed preload cannot load other files, it bundles what it imports, and since [ADR 0033](0033-procedural-and-popup-filters-and-exceptions-per-domain.md) that included the evaluator of procedural filters of the filter engine, `@ghostery/adblocker-extended-selectors`. On 2026-12-08, `out/preload/frame.cjs` was 16,078 bytes, and the performance checks fail every preload over 20 KiB, 20,480 bytes (`preloadBytes`, [ADR 0017](0017-performance-budgets-in-ci.md)). The changes planned next add about 5 KB to the frame preload: `prompt()` in frames that a page writes itself, video files, the activations of links and sign-in forms.

Measured with the source map of the build, the evaluator took about 7.3 KB of the minified preload: its evaluation 6,166 bytes, its parser 835 bytes and its tables of pseudo-classes 252 bytes, and its licence comments another 2.0 KB. Only frames whose rules hold procedural filters use it. With the data of 2026-12-08, the pages of `example.com` and `bbc.com/news` had none, a video page of `youtube.com` one, a search of `google.com` three and `reddit.com` four. Every other frame parsed the evaluator for nothing.

What the evaluator could become is bounded:

- A frame asks for its rules with one synchronous message, `blocker.frame`, and waits for the answer ([ADR 0028](0028-content-blocker-rules-through-a-frame-preload.md)), so what the answer carries has to be in the memory of the browser process, not read from disk for each frame.
- The preload's own world holds `ipcRenderer`; code that it compiled from a message, with `eval` or `new Function`, would have its reach.
- In the page's own world, the page could see, call and change the evaluator, or replace `querySelectorAll` so that the rules find nothing, and a frame sandboxed without `allow-scripts` runs no script in that world at all.
- `webFrame.executeJavaScriptInIsolatedWorld` runs code from the preload at once in an isolated world of its frame, also in frames of other sites, as the scriptlets of [ADR 0031](0031-scriptlets-in-their-own-scope-and-world.md) do. Chromium runs the scripts of an isolated world also in a frame whose own scripts are off.

## Decision

- **A page script:** the evaluator moves into `app/src/page-scripts/procedural.ts`, built like the page scripts of [ADR 0057](0057-reader-view-and-picture-in-picture-in-isolated-worlds.md) into `out/preload/page-scripts/procedural.cjs`, minified and with what it imports. Its `run(rules)` does what the frame preload did: it applies the rules once the document exists and again when it changes, at most every 100 ms; elements of a hiding rule get the attribute that the frame's style sheet hides, other rules run their directive, such as removing the element, each rule handles an element once, and a rule that the evaluator cannot handle changes nothing. The frame preload no longer imports the evaluator.
- **Read once:** the code for web pages (`main/web-requests.ts`), which loads before the first web page, reads the file once and keeps its text. An answer that needs it before the read has ended waits for that read; no answer reads the file again. If it cannot be read, the browser logs it once, and frames get their other rules without the procedural ones.
- **The answer:** `blocker.frame` answers with the style sheet, the scriptlets, whether the frame reports its elements and whether it finds no cookies; the procedural rules no longer come as data. A frame whose rules hold procedural rules also gets `procedural`: the page script with its rules, as one expression that `wrap()` of `main/page-scripts.ts` builds, which calls `run()` with the rules as JSON inside a function of its own, so the script defines no globals. A frame without procedural rules gets no script, nor does any frame that gets no rules: those of reader views and of the browser's own pages, and every frame while the blocker is off or for a site without blocking.
- **World 1001:** after the scriptlets, the frame preload runs that expression with `webFrame.executeJavaScriptInIsolatedWorld` in `scriptletWorld`, the world of the scriptlets that must not run in the page's world. As for the scriptlets, it only checks that the value is a string. Its own world compiles no code: no `eval` and no `new Function`.
- **Why the world of the scriptlets, not a new one:**
  - It keeps the evaluator as far from the page as a new world would: the page shares the document with it, but neither its globals nor its prototypes, so the page's scripts can neither see, call nor change it, and what they replace in their own world does not reach it.
  - Only code that the browser brings runs in it: the scriptlets for that world, 22 of the 151 in the data of 2026-12-08, such as `set-attr`, `remove-class` and `trusted-click-element`, and now the evaluator, each in a function of its own. None of those scriptlets changes a built-in of the world. uBlock Origin, too, runs its procedural filters and its scriptlets for the isolated world in one world, that of its content scripts.
  - Frames with procedural rules often have scriptlets for that world as well, such as a video page of `youtube.com` (one procedural rule, two such scriptlets) and a search of `google.com` (three and one): one world gives them one more script context at most, not two.
  - No new number has to be named next to Electron's 999 and the 1002 of [ADR 0057](0057-reader-view-and-picture-in-picture-in-isolated-worlds.md).
- **Unchanged:** the channel and its checks ([ADR 0028](0028-content-blocker-rules-through-a-frame-preload.md), [IPC](../architecture/ipc.md)): only frames of web sessions get rules, for the address that the browser process reads from the frame, never from the message, and no channel is added. What the rules do stays as it was: in the main frame and the frames in it, also those sandboxed without scripts, for elements added later, and not while the blocker is off or for a site without blocking.

## Consequences

Positive:

- The frame preload shrinks from 16,078 to 6,307 bytes, from 6,084 to 2,780 bytes with gzip, which leaves about 14 KB of its budget for the next changes.
- Frames without procedural rules, most of them, no longer parse the evaluator.
- The page script is 9,874 bytes, 3,611 with gzip, under the budget of 20 KiB of every page script.
- The page's scripts cannot reach the evaluator. The end-to-end tests check that a page that replaces `querySelectorAll`, `matches`, `setAttribute` and `remove` in its own world, and that holds an image named `documentElement`, still has its elements hidden and removed, and that the rules apply in a frame of the page and in one sandboxed without scripts; with the page script in the page's world, they fail.

Negative:

- A frame with procedural rules gets about 10 KB more in its synchronous answer, the page script, which carries its rules as JSON (0.5 to 1.8 KB in the pages measured), and compiles it; before, every frame parsed the evaluator with the preload.
- Such a frame creates world 1001 when no scriptlet did, one more script context; its memory was not measured.
- Elements of the page whose names hide properties of the document in every world can still stop a single rule, such as an image named `createExpression` one with `:xpath()`.
- A scriptlet for world 1001 that changed a built-in of its world would reach the evaluator. The scriptlets come from the pinned sources of uBlock Origin ([ADR 0031](0031-scriptlets-in-their-own-scope-and-world.md)), and none of those of 2026-12-08 does.
- Frames with procedural rules that ask before the file has been read wait for that read, once per start; the filter engine, which they wait for as well, takes longer to load.
- The start-up path of the main process grows by 26 bytes: the start passes the folder of the page scripts to the code for web pages, which loads later.

## Alternatives considered

- **A world of its own, such as 1003:** as far from the page as world 1001, and out of reach of the scriptlets, but a frame with both would get two script contexts instead of one, to guard against scriptlets that come from the same pinned sources as the rest of the content blocker.
- **The page's own world:** the page could see, call and change the evaluator, and keep its elements from being hidden by replacing `querySelectorAll` or `setAttribute`; frames sandboxed without `allow-scripts` would lose their procedural rules.
- **`eval` or `new Function` in the preload's world:** would compile code from a message where `ipcRenderer` is, and give any flaw in what the browser sends its reach.
- **A second, asynchronous message for the script:** one more channel from web content, which [ADR 0007](0007-ipc-contracts-and-validation.md) allows only as an exception, with checks of its own, for a script that the synchronous answer can carry.
- **Running the script from the browser process:** `WebFrameMain.executeJavaScript` has no isolated worlds in Electron 45 ([ADR 0057](0057-reader-view-and-picture-in-picture-in-isolated-worlds.md)).
- **The evaluator in the preload under a larger budget:** every web frame would keep parsing code that few of them use, which the budgets of [ADR 0017](0017-performance-budgets-in-ci.md) are there to prevent.
