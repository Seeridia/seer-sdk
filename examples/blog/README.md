# Blog

For an end-to-end demo, use npm run demo:sso in the Authority repo. It uses these files with two local hosts, a disposable database and simulated GitHub. To run against your own **test** issuer, export the four SEER variables in the SDK README, point the registered HTTPS site at loopback port 4100 via your development TLS proxy and run node examples/blog/start.mjs. Register /auth/callback with openid profile email. Memory-only development example, including drafts. Enforce request body size limits at your proxy. Never run it with real users.
