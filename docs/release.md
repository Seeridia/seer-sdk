# Install and release · 0.2 preview

All nine npm packages are published at `0.2.0` with the `next` tag. Use exact versions for reproducible installs. Python users can install `seer-authority[fastapi]==0.2.0` from PyPI. Both registries match the verified GitHub release archives.

To use the archives directly, run this example in an empty directory. It installs the matching React, browser and server packages.

```sh
gh release download v0.2.0 --repo Seeridia/seer-sdk --pattern '*.tgz' --pattern SHA256SUMS
grep '  seeridia-.*\.tgz$' SHA256SUMS | shasum -a 256 -c
npm install ./seeridia-authority-0.2.0.tgz ./seeridia-authority-react-0.2.0.tgz ./seeridia-authority-server-0.2.0.tgz react@19
```

For Next include browser, React, server and Next tarballs. For Nuxt include browser, Vue, server and Nuxt. For Svelte install the browser and Svelte archives. Admission requires the server. Each adapter needs the corresponding peer framework. Install all matching internal dependencies in one command. Python distribution names begin with seer_authority. Verify its wheel against SHA256SUMS and install the local wheel with the fastapi extra.

## Maintainers

CI is read-only on pull requests. Push a protected version tag only after the main branch is green, names and versions match, secret and license checks pass, and the changelog and protocol fixtures are current. The release workflow reruns checks, packs, tests an empty consumer, builds both full-stack applications, and uploads the tested archives and hashes. The Python workflow waits for the archives and verifies them before the pypi environment can use an OIDC identity. Bind PyPI to publish-python.yml. Bind npm packages to publish-npm.yml in the npm environment. For the initial preview the npm bootstrap is separate, using the GitHub release archives through the authenticated owner. Use `next` for previews. Future tags publish with OIDC. Never put a maintainer login or production secret in CI.

Do not replace artifacts for an existing version. Correct defects in a new release. Withdraw recommendations for a bad version, pin a previously verified version, publish a migration note, and issue an advisory for security fixes. The only tested line at first publication is 0.1. Version 1 stability requires independent onboarding and deployment drills. No known compatibility with pre-preview experimental wire formats is assumed.

Only a version tag can deploy to the npm environment. Use the same tag to retry transient failures. If release code must change, cut a new patch version and keep existing releases intact. Pass an explicit local path such as `./dist/package.tgz` to npm.
