# SEER SDK

This repository owns the SDKs, framework adapters, CLI, MCP server and examples. [SEER Authority](https://github.com/Seeridia/seer-authority) owns the issuer, management API and [shared documentation site](https://github.com/Seeridia/seer-authority/tree/main/apps/docs).

## Work on the affected integration

- Check `git status -sb` and the staged diff. Preserve unrelated work. Follow [CONTRIBUTING.md](CONTRIBUTING.md), use [.node-version](.node-version) and run `npm ci --ignore-scripts` at the root when dependencies are needed. Use the Python setup from [CI](.github/workflows/ci.yml) in an isolated environment.
- Follow the [host contract](contracts/host.md) and [adapter boundaries](docs/decisions.md). Keep protocol logic in [browser](packages/browser), [server](packages/server) and [Python](python/src/seer_authority). Update affected exports, types, fixtures and examples together.
- For embedded login, reuse the shipped logo, button and themes. Mount one sign-in surface. Keep credentials inside the issuer frame. Check the registered origins and confirm the host session after completion. Preserve cancellation, account switching, refusal and cleanup without forcing a popup or redirect.
- The host owns its session and business permissions. Preserve Authority admission checks. Use synthetic fixtures and reserved example domains. Keep live credentials, internal addresses and personal data out of browser bundles, examples, logs, agent prompts and archives. Follow [SECURITY.md](SECURITY.md) for private reports.

## Update management clients from one contract

1. Record the reviewed [Authority OpenAPI](https://github.com/Seeridia/seer-authority/blob/main/docs/contracts/management.openapi.json) revision. For adjacent checkouts, set `spec=../seer-authority/docs/contracts/management.openapi.json`. Run `npm run check:management -- "$spec"` to compare with the server. The no-argument check only compares local snapshots and operations.
2. For an intentional change, update the clients and run `npm run check:management -- "$spec" --write`. Review the [TypeScript](packages/management/routes.json) and [Python](python/src/seer_authority/_management.json) snapshots, then repeat the comparison with `"$spec"` and no `--write`. Check affected CLI and MCP writes for preview, confirmation and idempotent retries.
3. Follow the [upgrade order](docs/release.md#management-api-upgrade-order). Verify server support before releasing changed clients. Keep clients of older servers pinned to compatible versions.

## Verify the smallest relevant scope

| Change | Local check |
| --- | --- |
| Prose or agent instructions | Review the full diff, links, commands and examples. Skip local builds for wording alone. |
| Adapter, CLI or Python behavior | Reproduce and rerun the affected case, e.g. `node --test tests/cli.test.mjs` or `python -m pytest -c python/pyproject.toml -q python/tests/test_management.py`. |
| UI or brand | Select the relevant [UI](tests/ui.test.mjs) or [brand](tests/brand.test.mjs) cases. Check the changed flow on desktop and narrow screens. |
| Identity, admission or management | Check an allowed case and a relevant refusal with isolated fixtures. For both management clients, follow the [integration setup](docs/release.md#maintainers) and run `PYTHON=python node --test tests/management.test.mjs`. |
| Packaging or exports | Use `npm run pack` for npm archives. Install the affected archive and its matching dependencies in a clean consumer. Check Python distributions with the Python CI steps. |

Add a regression when coverage misses the failure. Expand for shared protocols, dependencies, unexplained failures or explicit requests. Reuse equivalent results. `npm run verify` compares local snapshots, runs JS tests, packs and checks release contents. CI also checks server types, Python and interoperability. Use Chromium for browser cases and a real Redis server for store races.

## Publish only when authorized

1. Confirm the push destination is the public `Seeridia/seer-sdk` repository. Review staged files for secrets and sign commits. A push to `main` runs CI. For a release, follow the [release guide](docs/release.md), match versions and exact internal pins, then check the [package order](scripts/npm-packages.mjs), licenses, changelog and fixtures.
2. Point the new protected `vX.Y.Z` tag at the approved `main` commit only after its CI passes. Pushing the tag triggers both release workflows. The [npm workflow](.github/workflows/publish-npm.yml) creates the GitHub release and publishes verified previews to `next`. The [PyPI workflow](.github/workflows/publish-python.yml) waits for that release job on the same tag and commit, then verifies the archives. Both use trusted publishing.
3. On failure, compare published and staged versions and digests with the tested artifacts. Retry only transient failures on the same tag. For a first publication, use the checked Actions archives and leave any account verification to the owner. Never replace a published archive or move its tag. Ship code fixes as a new version.
4. Verify public registry versions, npm distribution tags, checksums and clean installs. Report the release and any gaps. Hand the exact SDK tag to Authority maintainers for the reference snapshot, console commands and bilingual guides.
