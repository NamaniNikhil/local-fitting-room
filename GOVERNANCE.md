# Governance

## Current model

Local Fitting Room is a single-maintainer project. [@NamaniNikhil](https://github.com/NamaniNikhil)
is the maintainer and has final say on scope, releases, and access. The goal is
to add a second administrator so that review and release access do not depend on
one person; see [MAINTAINERS.md](MAINTAINERS.md).

This is not a foundation project, a company, or a consensus-only collective. It
is an open-source codebase with a clear owner and a preference for discussing
decisions in public.

## Decision-making

Day-to-day changes use **lazy consensus**: a proposal or pull request is
assumed accepted if no maintainer objects within a reasonable review window,
typically 7 days for non-trivial changes. Silence is not approval for changes
that touch security boundaries, licensing, or the project's public contract;
those need an explicit maintainer approval.

Substantial decisions — the kind that are expensive to reverse — are recorded
as Architecture Decision Records in [`docs/adr/`](docs/adr/). Examples include
the inference model, the transport between extension and server, and any change
to the default trust boundary. An ADR states the context, the decision, the
alternatives considered, and the consequences, including what gets harder.

Disagreements are resolved by the maintainer after public discussion. If you
think a decision is wrong, argue it in an issue or discussion with evidence;
"this is how another project does it" is not by itself an argument about this
project's constraints.

## Becoming a maintainer

Contributors become maintainers through sustained, useful participation, not
through a title request. The usual path:

1. Land several non-trivial changes that show sound judgment about the
   project's scope, security boundaries, and no-build-step constraint.
2. Review others' pull requests thoughtfully and consistently.
3. Take responsibility for a area — for example the server backends, the
   widget, or the test suite — and keep it healthy.
4. Be nominated by the current maintainer, with a public note in an issue or
   discussion.

A new maintainer gets triage and merge access. A second administrator gets
repository administration and release rights, and is expected to review
security-sensitive changes rather than merge them alone. Maintainers who become
inactive for an extended period may be moved to emeritus status.

## Releases

There is no fixed release train. Releases happen when user-visible changes
accumulate, or sooner for a security fix. The version follows semantic
versioning for the extension's user-facing behavior and the server's HTTP
contract:

- **Patch** for compatible fixes and documentation.
- **Minor** for compatible features, new backends, or new configuration.
- **Major** for a breaking change to storage keys, the server request/response
  shape, or the security model.

Release steps: update `CHANGELOG.md`, confirm the version in `manifest.json`,
run the Node test suite and the OpenRouter catalog check, then tag and publish.
The changelog is the release note; entries name the user-visible change and any
migration or security impact.

## Decision records

ADRs live in [`docs/adr/`](docs/adr/) and are numbered sequentially. A new ADR
is proposed in a pull request, reviewed like code, and merged when accepted.
Superseding an ADR means adding a new record that references the old one, not
rewriting history.

## Security and conduct

Security reports follow [SECURITY.md](SECURITY.md) and are handled privately.
Conduct reports follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Neither is
debated in public while a report is open.
