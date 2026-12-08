# 0075. Blocker data measured apart from the unpacked size

## Status

Accepted. Changes the size budget of [ADR 0017](0017-performance-budgets-in-ci.md): the unpacked package without the data of the content blocker may be at most 10 MB larger than the Electron distribution, and that data has a budget of 40 MB of its own.

## Date

2026-12-08

## Context

[ADR 0017](0017-performance-budgets-in-ci.md) lets the unpacked package be at most 25 MB larger than the Electron distribution. The package also holds the data of the content blocker, which `tools/blocker/build.ts` builds from the current filter lists whenever a package is built ([ADR 0027](0027-blocker-with-the-default-lists-of-ublock-origin.md)). On 2026-11-01, the engine of the then seven lists took 6.3 MB.

On 2026-12-08, the data of the 16 lists took 25.2 MB (26,406,929 bytes), the main engine 22.3 MB of it. Of the 27.6 MB of filters, 18.3 MB came from the Online Malicious URL Blocklist: 180,284 addresses of malware that URLhaus finds online that day, 98 % of them files on `github.com` and `raw.githubusercontent.com`. The list changes twice a day. Within one hour, the package of every system grew by 0.7 to 0.8 MB without a change of code, and the macOS package went over its budget: 277.6 MB against 252.6 MB for the distribution.

## Decision

- The size budget measures the unpacked package without the folder `blocker` of its resources against the Electron distribution: at most 10 MB more. On 2026-12-08, the package without the data was smaller than the distribution on every system: by 0.2 MB on macOS, 5.9 MB on Linux and 46 MB on Windows, as it ships only two of Electron's languages.
- The data of the content blocker has a budget of its own: at most 40 MB, about one and a half times its size on 2026-12-08. The usual changes of the lists pass; a list that suddenly grows much larger stops the build and asks for a decision.
- The perf job reports both rows (`tools/perf/sizes.ts`).

## Consequences

Positive:

- A change of code that grows the package shows against a budget that the filter lists do not move, and the browser's own files have less room than before.
- A sudden growth of the lists still fails the build.

Negative:

- The package as a whole may grow more than before: up to the distribution plus 10 MB plus 40 MB of data.
- The engine in memory grows with the data; only the memory budgets of [ADR 0017](0017-performance-budgets-in-ci.md) measure that.

## Alternatives considered

- **A larger budget for the whole package:** the next growth of the malware list would fail it again, and a growth of the browser's own files could hide in the room that the lists leave.
- **Fewer addresses of malware, for example only whole hosts:** would weaken the protection that [ADR 0018](0018-content-blocker-engine.md) promises, as a single malicious file on a host such as `raw.githubusercontent.com` would no longer be blocked.
- **Lists pinned in the repository:** would keep the size stable, but every package would ship older lists, and the repository would hold tens of megabytes of lists of others.
