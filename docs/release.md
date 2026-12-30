# Install and release · 0.4 preview

Download the release archives and `SHA256SUMS` from [v0.5.0](https://github.com/Seeridia/seer-sdk/releases/tag/v0.5.0) into `dist/` for a local installation. To build from source instead, use `npm ci --ignore-scripts` and `npm run verify` to produce and verify local archives. The following example runs from the SDK root and installs the management client with both executables in a disposable consumer.

```sh
cd dist
shasum -a 256 -c SHA256SUMS
archives=$PWD
cd "$(mktemp -d)"
npm init -y
npm install --ignore-scripts "$archives/seeridia-authority-management-0.5.0.tgz" "$archives/seeridia-authority-mcp-0.5.0.tgz" "$archives/seeridia-create-authority-0.5.0.tgz"
npx --offline create-authority mcp config
npx --offline -y @seeridia/authority-mcp@0.5.0 --help
```

Use exact preview versions or the `next` npm tag. Pin the package version in automation. Install Python with `python -m pip install 'seer-authority==0.5.0'` or use the verified wheel. The management client requires no FastAPI extra.

For Next include browser, React, server and Next tarballs. For Nuxt include browser, Vue, server and Nuxt. For Svelte install the browser and Svelte archives. Admission requires the server. Each adapter needs the corresponding peer framework. Install all matching internal dependencies in one command. Python distribution names begin with seer_authority. Verify its wheel against SHA256SUMS and install the local wheel with the fastapi extra.

## Management API upgrade order

The new management clients target SEER Authority v0.2.0 or later. Keep the existing SDK, CLI and MCP versions pinned for the legacy hosted management API until the server upgrade is complete. Verify the server against the public contract before releasing the new clients. Browser and backend sign-in calls are unchanged.

For TypeScript, replace the former hosted input types with `AppInput` or infer the input from `ManagementClient`. Use a one-element `redirectUris` tuple for creation or a callback change. Application details now require `environment` and a `purpose` of `reader` or `admin`. Python enforces the same constraints.

## Maintainers

The release set and order live in `scripts/npm-packages.mjs`. Both `@seeridia/authority-mcp` and `@seeridia/create-authority` require the exact matching `@seeridia/authority-management` version. Both packages use the same Trusted Publisher as the other npm packages (`Seeridia/seer-sdk`, `publish-npm.yml`, environment `npm`). For 0.3.0, the two new packages were approved on npm from the checked Actions archives. The publish job verified their SHA-512 integrity before publishing the CLI. Do not reuse a previous release tag or include secrets in the package.

Use the [public SEER Authority contract](https://github.com/Seeridia/seer-authority/blob/main/docs/contracts/management.openapi.json) as the sole source for both management clients. Use a reviewed checkout of `Seeridia/seer-authority` and record its revision. The commands below assume it is next to the SDK checkout. Adjust the path if necessary. With no file, `npm run check:management` checks the two snapshots and the SDK operations offline.

```sh
spec=../seer-authority/docs/contracts/management.openapi.json
npm run check:management -- "$spec"
```

For an intentional contract change, update the clients, CLI, MCP, examples and tests together. Regenerate both snapshots from that same file, review the changes and repeat the comparison without `--write`.

```sh
npm run check:management -- "$spec" --write
git diff -- packages/management/routes.json python/src/seer_authority/_management.json
npm run check:management -- "$spec"
PYTHON=python node --test tests/management.test.mjs
```

The integration suite requires OpenSSL and the installed Python distribution. It creates disposable local TLS identities, checks all 35 operations over mTLS and verifies pinned npx startup without contacting a registry. For a published preview use `npx -y @seeridia/authority-mcp@0.5.0`. Preview releases use the `next` tag.


CI is read-only on pull requests. Push a protected version tag only after the main branch is green, names and versions match, secret and license checks pass, and the changelog and protocol fixtures are current. The release workflow reruns checks, packs, tests an empty consumer, builds both full-stack applications, and uploads the tested archives and hashes. The Python workflow waits for the archives and verifies them before the pypi environment can use an OIDC identity. Bind PyPI to publish-python.yml. Bind npm packages to publish-npm.yml in the npm environment. For the initial preview the npm bootstrap is separate, using the GitHub release archives through the authenticated owner. Use `next` for previews. Future tags publish with OIDC. Never put a maintainer login or production secret in CI.

Do not replace artifacts for an existing version. Correct defects in a new release. Withdraw recommendations for a bad version, pin a previously verified version, publish a migration note, and issue an advisory for security fixes. The only tested line at first publication is 0.1. Version 1 stability requires independent onboarding and deployment drills. No known compatibility with pre-preview experimental wire formats is assumed.

Only a version tag can deploy to the npm environment. Use the same tag to retry transient failures. If release code must change, cut a new patch version and keep existing releases intact. Pass an explicit local path such as `./dist/package.tgz` to npm.
