# 0066. No way past some certificate warnings

## Status

Accepted. Amends [ADR 0059](0059-site-information-with-checked-certificates.md): a certificate warning offers the way past it only where Chromium would. Built in the fixes of 0.1.0-beta.7.

## Date

2026-12-07

## Context

The warning of a certificate that is not trusted offered **Continue to site** for every certificate error, unless the policy `SSLErrorOverrideAllowed` forbade it. Chrome offers no way past a certificate that is revoked or broken, nor on a site that asked for secure connections only with HTTP Strict Transport Security (HSTS), as such a site never has a reason to show an untrusted certificate, while an attacker in the network has every reason to. Electron's `certificate-error` event does not tell whether Chromium counts an error as fatal, and Electron has no API that tells whether a host is on the list of HSTS.

## Decision

- **Broken certificates:** after `ERR_CERT_REVOKED` and `ERR_CERT_INVALID`, the warning says that the certificate has been revoked or is broken, and offers no way on.
- **Sites that ask for secure connections only:** a site counts as such when its top-level domain is on Chromium's preload list as a whole (`.app`, `.dev`, `.page`), or when it sent `Strict-Transport-Security` with a `max-age` above 0 in a response over https in the same session, which `max-age=0` takes back; as in Chromium, an IP address never counts. A response that came with a certificate that the user accepted counts for nothing, as in Chromium. The note holds for the host name on every port, keeps at most 1,000 hosts per session and ends with its session; a private session keeps its own.
- **The reason shows:** the problem of a tab carries `refused` (`managed`, `strict` or `broken`), and the warning names it instead of the policy of the organization. `CertificateExceptions.refusal` decides it, and `allow` refuses the certificate for the same reasons, so no message of the shell can go round it.

## Consequences

- A person can no longer click through a warning that Chrome would not let them past; the address of such a site stays in the address bar, and **Go back** leaves it.
- The notes of HSTS do not outlive the session, and Chromium's full preload list is not built in: a site of another domain that is on the list, visited for the first time in a session under an attack, still offers the way past its warning. Chromium itself still upgrades its addresses to https by its own list.

## Alternatives considered

- **Building in Chromium's preload list:** about 150,000 entries, which would grow the package and need updates of their own; the three domains cover the sites that are on it by their domain.
- **Keeping the notes in the profile:** a list of the sites that a person visited, written to the disk, which private windows could not keep apart; Chromium's own state already protects its connections.
