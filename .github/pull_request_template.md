<!--
Thanks for contributing. Keep this short and concrete. Security issues do not
belong here; see SECURITY.md.
-->

## Summary

<!-- What changed, and why? Link the issue or discussion if there is one. -->

## Test plan

<!-- What did you run? Paste the relevant output. -->

- [ ] `sh scripts/test.sh` passes
- [ ] `python3 server/backends/openrouter.py --check` passes (if the change
      touches the OpenRouter backend or model handling)
- [ ] Manually loaded the unpacked extension and exercised the changed path
      (describe below)

<!-- Manual steps / observed result: -->

## DCO

- [ ] Every commit is signed off (`git commit -s`), certifying the
      [Developer Certificate of Origin 1.1](https://developercertificate.org/).

## Privacy and security impact

<!--
Does this change transmit, store, or log images, tokens, page URLs, or other
user data? Does it touch the bearer token, CORS policy, SSRF guard, payload
limits, or a network destination? If yes, state what, where, when, retention,
and cost. If no, say "No change to data flows or trust boundaries."
-->

## UI changes

<!-- Screenshot or short capture for user-visible changes. Delete if not applicable. -->

## Checklist

- [ ] No new build step, bundler, or package manager was added.
- [ ] No new runtime dependency, or the dependency has a written justification
      (what it replaces, license, maintenance and security cost).
- [ ] Documentation under `docs/` and the README were updated if behavior or
      configuration changed.
- [ ] I have read [CONTRIBUTING.md](../CONTRIBUTING.md).
