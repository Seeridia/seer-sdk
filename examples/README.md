# Running samples

Run from the SDK root with Node 24 and npm ci --ignore-scripts. For html, react, vue or svelte, run `node scripts/bundle.mjs react` (replace react with the desired framework). Serve the generated dist/react directory on the same HTTPS origin as any [host backend](../packages/server/examples). Use DEV data only. Login is functional when the issuer and registered callback are configured.

Use `npm --prefix examples/next run dev` or `npm --prefix examples/nuxt run dev` for full-stack projects. Configure the four server variables in the [README](../README.md) first, including the exact externally visible application URL. Production requires DATABASE_URL pointing at the site's own PostgreSQL database. Run `node examples/setup-store.mjs` under the provisioning role before serving traffic. Do not log query strings. Only expose a validated public host through a trusted TLS proxy.

The [Blog sample](blog) includes resource checks. The [FastAPI sample](fastapi) has a separate Python installation guide. Run `npm run verify` for the browser/Node pair tests and see [Vue + FastAPI](../tests/interop) for cross-language checks.
