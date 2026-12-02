# Maintainers

| Role | Person | Responsibilities |
| --- | --- | --- |
| Maintainer, administrator | [@NamaniNikhil](https://github.com/NamaniNikhil) | Triage, review, merges, releases, security response, repository administration |

## Current state

The project has one maintainer. That is a bus-factor of one: review, release,
and security response all depend on the same person. The stated goal is to add
a second administrator with repository administration and release access, so
that no single account is a bottleneck or a single point of failure.

## Becoming a maintainer

See [GOVERNANCE.md](GOVERNANCE.md#becoming-a-maintainer). In short: land
non-trivial changes, review others' work consistently, take ownership of an
area, and be nominated publicly. Maintainer status is about judgment and
responsibility, not commit count.

## Areas that need an owner

These are the natural areas for a second maintainer or reviewer:

- **Server and backends** — `server/tryon_server.py`, `server/backends/`, the
  backend contract, and payload/auth handling.
- **Extension runtime** — `background.js`, content scripts, the widget, storage,
  and the SSRF guard.
- **Tests and CI** — the plain-Node test suite and whatever automation is added
  around it.
- **Documentation and threat model** — keeping the stated boundaries true as
  the code changes.

## Contact

- Security: use GitHub Security Advisories, per [SECURITY.md](SECURITY.md).
- Conduct: contact the maintainer privately through GitHub, per
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Everything else: GitHub Discussions or issues.
