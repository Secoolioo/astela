# 0074. Short names in the chunks of dependencies

## Status

Accepted. Changes how [ADR 0045](0045-minified-main-bundle-with-names-kept.md) minifies the chunks of the main process that hold only dependencies; the budget of [ADR 0017](0017-performance-budgets-in-ci.md) stays.

## Date

2026-12-08

## Context

[ADR 0045](0045-minified-main-bundle-with-names-kept.md) keeps the names of functions and classes in every chunk of the main process, so that stack traces in the logs name the functions they pass through. The fixes and features of 0.1.0-beta.8, such as the protections of profiles and downloads, the schemes of the address bar, links to mail programs, the diagnostics page, pop-ups by site and the password vault, grow the start-up path by about 3 KiB, which would take it past the 150 KiB of [ADR 0017](0017-performance-budgets-in-ci.md).

valibot, which every start reads, is a chunk of its own that holds only its code. Its names help no one who reads a log of Astela: a stack trace that passes through it names the schema call of Astela's code that it came from.

## Decision

- A chunk of the main process whose modules all come from `node_modules` gets short names for its functions and classes as well.
- A chunk with one module or more of Astela's own code keeps the names of its functions and classes, as before.
- Licence comments stay in every chunk.

## Consequences

Positive:

- The start-up path falls by 1.4 KiB, from 148.3 to 146.9 KiB (151,827 to 150,374 bytes) on 2026-12-08, which leaves room for 0.1.0-beta.8.

Negative:

- A stack trace that passes through valibot or another dependency names short names there; the frames of Astela's code keep their names.

## Alternatives considered

- **Short names in Astela's code too:** would take about 6 KiB more off the start-up path, but the stack traces of the browser process would no longer name its functions.
- **More of the window and of `bootstrap.ts` behind `import()`:** saves bytes as well, but every lane of 0.1.0-beta.8 changes `bootstrap.ts`; it stays an option for later releases.
- **A larger budget:** the budget holds the start of the browser to what it was, which is its purpose.
