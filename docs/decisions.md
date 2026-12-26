# Architecture decisions · protocol 1

## 1. OpenID Connect and optional admission

The site uses a confidential authorization-code client, PKCE S256, state, nonce, issuer, exact callback, signed ID token and subject validation. Standard applications own local authorization. An enhanced deployment explicitly supplies a server-only adapter, separate mTLS identity and service binding. An unavailable or denied check blocks access. Events accelerate local cleanup and never grant access.

## 2. Session ownership

The provider owns its login session. Sites use distinct cookies and storage namespaces. Local sign-out affects one site. Server-side application hooks map issuer and subject, block disabled users, and decide per-resource access. Site public IDs are derived locally. Keep the public ID secret stable across client secret rotations if continuity is required. Do not auto-link on profile fields or expose a privileged session for a review result. Python uses a local SQLite store for single-host deployments. Node supports PostgreSQL and Redis.

## 3. Same-origin browser protocol

The [host protocol](../contracts/host.md) keeps framework integrations thin. Form navigation works without frontend JavaScript. Popup completion has an unguessable transaction, short expiry and single pickup. Never put a provider token in the URL, postMessage, browser storage or rendered HTML. Set Referrer-Policy to same-origin for the initiating page so the form sends Origin. A notification alone never establishes identity. Explicitly design and verify CORS or cross-site use separately.

## Legacy migration

Replace the experimental custom login element with the browser package only after deploying same-origin routes. Keep the old callback until all outstanding attempts expire. Register a new, disabled client and verify its exact scopes, redirect, delivery and rollback. Exercise unbound, enrolled-only, denied and revoked accounts before moving traffic. Keep emergency access separate. Do not migrate sessions, overwrite roles or reuse live signing keys in a demo.
