# Contributing

Use Node 24 and the committed npm lockfile. Run `npm ci --ignore-scripts`, install a Playwright Chromium runtime and run `npm run verify`. Use redis-server on PATH for the Redis integration. Python checks are listed in .github/workflows/ci.yml.

Open a small pull request against main. Include the user-visible behavior, security impact, tests and migration notes. Change protocol fixtures and bilingual documentation with behavior changes. Use only synthetic examples and reserved example domains. Do not change admission defaults or contact existing services in a test. Keep type and runtime exports aligned.

By submitting a contribution you agree to license your contribution under Apache-2.0. New dependencies and artwork need identifiable sources and compatible redistribution terms. Security reports follow [SECURITY.md](SECURITY.md).

中文 · 提交前运行验证，说明行为和安全影响，测试仅使用合成数据。欢迎补充中英文文档和可复现示例。
