# Install and release · 0.3 preview

Download the release archives and `SHA256SUMS` from [v0.3.0](https://github.com/Seeridia/seer-sdk/releases/tag/v0.3.0) into `dist/` for a local installation. To build from source instead, use `npm ci --ignore-scripts` and `npm run verify` to produce and verify local archives. The following example runs from the SDK root and installs the management client with both executables in a disposable consumer.

```sh
cd dist
shasum -a 256 -c SHA256SUMS
archives=$PWD
cd "$(mktemp -d)"
npm init -y
npm install --ignore-scripts "$archives/seeridia-authority-management-0.3.0.tgz" "$archives/seeridia-authority-mcp-0.3.0.tgz" "$archives/seeridia-create-authority-0.3.0.tgz"
npx --offline create-authority mcp config
npx --offline -y @seeridia/authority-mcp@0.3.0 --help
```

Use exact preview versions or the `next` npm tag. Pin the package version in automation. Install Python with `python -m pip install 'seer-authority==0.3.0'` or use the verified wheel. The management client requires no FastAPI extra.

For Next include browser, React, server and Next tarballs. For Nuxt include browser, Vue, server and Nuxt. For Svelte install the browser and Svelte archives. Admission requires the server. Each adapter needs the corresponding peer framework. Install all matching internal dependencies in one command. Python distribution names begin with seer_authority. Verify its wheel against SHA256SUMS and install the local wheel with the fastapi extra.

## Maintainers

The release set and order live in `scripts/npm-packages.mjs`. Both `@seeridia/authority-mcp` and `@seeridia/create-authority` require the exact matching `@seeridia/authority-management` version. Both packages use the same Trusted Publisher as the other npm packages (`Seeridia/seer-sdk`, `publish-npm.yml`, environment `npm`). For 0.3.0, the two new packages were approved on npm from the checked Actions archives. The publish job verified their SHA-512 integrity before publishing the CLI. Do not reuse a previous release tag or include secrets in the package.

Check either OpenAPI 3.1 document alone or verify both together. To regenerate the two packages' matching snapshots after reviewing changes, supply both files and append `--write`. Review the diff, update tests and repeat the check without that flag. Offline CI checks the two snapshots without a sibling checkout.

```sh
npm run check:management -- ../seer-authority/docs/contracts/management.openapi.json ../seer-authority-oss/docs/contracts/management.openapi.json
PYTHON=python node --test tests/management.test.mjs
```

The integration suite requires OpenSSL and the installed Python distribution. It creates disposable local TLS identities, checks all 35 operations over mTLS and verifies pinned npx startup without contacting a registry. For a published preview use `npx -y @seeridia/authority-mcp@0.3.0`. Preview releases use the `next` tag.


CI is read-only on pull requests. Push a protected version tag only after the main branch is green, names and versions match, secret and license checks pass, and the changelog and protocol fixtures are current. The release workflow reruns checks, packs, tests an empty consumer, builds both full-stack applications, and uploads the tested archives and hashes. The Python workflow waits for the archives and verifies them before the pypi environment can use an OIDC identity. Bind PyPI to publish-python.yml. Bind npm packages to publish-npm.yml in the npm environment. For the initial preview the npm bootstrap is separate, using the GitHub release archives through the authenticated owner. Use `next` for previews. Future tags publish with OIDC. Never put a maintainer login or production secret in CI.

Do not replace artifacts for an existing version. Correct defects in a new release. Withdraw recommendations for a bad version, pin a previously verified version, publish a migration note, and issue an advisory for security fixes. The only tested line at first publication is 0.1. Version 1 stability requires independent onboarding and deployment drills. No known compatibility with pre-preview experimental wire formats is assumed.

Only a version tag can deploy to the npm environment. Use the same tag to retry transient failures. If release code must change, cut a new patch version and keep existing releases intact. Pass an explicit local path such as `./dist/package.tgz` to npm.
