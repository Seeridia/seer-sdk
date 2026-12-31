# Changes

## Unreleased

- Discover per-application external shortcuts with the browser, Node.js and Python SDKs. Existing GitHub and passkey hints retain the `seer_method` spelling.
- Choose a SEER account or an isolated external popup in a single embedded sign-in surface. Preserve the host page when blocked or cancelled and verify the site session before resuming.
- Older hosts and issuers returning 404 keep the original frame flow. Update both host and browser to enable the chooser.

## 0.5.0 · Unified management API

- Upgrade Authority to v0.2.0 before updating the management clients, CLI or MCP. Keep 0.4.1 pinned for older management servers.
- Use the same application schema in TypeScript and Python. Applications have an environment and one exact callback. Replace the old hosted input types with AppInput.
- The browser login and session APIs are unchanged. The demo points to the renamed Authority repository.

## 0.4.1 · Sign-in messages

- Clarify the English and Chinese prompts for blocked popups, expired sign-in requests and unconfirmed sessions. Distinguish pending review from denied app access.
- Make cancellation and app-only sign-out explicit in the browser, React, Vue and Svelte components. The sign-in flow, protocol and access rules are unchanged.

## 0.4.0 · Embedded sign-in and consent

- Choose a full, compact or borderless layout and a light, dark or automatic theme for host controls.
- Keep embedded sign-in on the current page when a retry is needed.
- Limit optional profile and email fields to granted scopes in the Node.js and Python SDKs.

## 0.3.0 · Private management

- Add TypeScript and Python management clients and 35 local stdio MCP tools backed by the official MCP SDK.
- Add CLI management commands and a placeholder-only MCP template. CLI and MCP changes default to preview.
- Support private ingress mTLS from local PEM files, pin the MCP preview and validate success responses against the hosted and OSS contracts.
- Check the OpenAPI operation IDs, methods, scopes and arguments. Verify the management clients from published-format archives using only synthetic data.
- Delegate embedded WebAuthn retrieval to the exact HTTPS frame origin and disable credential creation in the frame.

## 0.2.0 · Embedded sign-in

- Sign in without leaving the application in HTML, React, Vue, Svelte, Next.js and Nuxt. Register the parent origin and configure a dedicated HTTPS frame origin on the server.
- Verify the embedded result on Node.js and Python backends before resuming a protected action.
- Generate frontend examples with the CLI and check configuration with `doctor --offline --embedded`.
- Use eight pairs of portrait and landscape SVGs from the browser package.

## 0.1.4 · Sign-in assets

- Ship the official SEER vector, button styles and design tokens in the browser package.
- Keep the preview version aligned across adapters, CLI and Python. Authentication and authorization policies are unchanged.

## 0.1.3 · GitHub and PyPI only

- The first sign-in kit archives passed verification. npm treated the archive path as a Git dependency, so use 0.1.4 for the npm packages.

## 0.1.2 · Unpublished

- The PostgreSQL integration test hit a shutdown race on Linux. The test now waits for all client connections to close.

## 0.1.1 · Unpublished

- The clean install check stopped this tag before publication. Version 0.1.2 restores the server workspace TypeScript lock entry.

## 0.1.0 · Public preview

- Host protocol v1, CLI and browser components for native JS, React, Vue and Svelte.
- Node 24 ESM, Fetch, Express 5, Fastify 5, Hono 4, Next 16 App Router and Nuxt 4 Nitro samples.
- Starlette/FastAPI with embedded single-host transactional storage. Node admission adapter and optional host session hooks.
- Signed OpenID Connect login, local logout and review-only responses. Account administration belongs in the identity center. No implicit administrator grant, shared cross-site cookie or automatic linking.
- Stable support, global logout across unrelated sites, mobile native SDKs and certification are outside this preview. Framework compatibility beyond the CI matrix is unverified.
