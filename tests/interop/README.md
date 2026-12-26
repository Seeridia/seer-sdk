# Vue + FastAPI browser test

Run from the SDK root with the Node 24 workspace dependencies installed and Python 3.11+ in an
isolated environment. On Linux CI, install Playwright Chromium once if the runner lacks it.

```sh
python -m pip install './python[fastapi]' pytest uvicorn
npx playwright install --with-deps chromium
PYTHON=python node --test tests/interop/vue-fastapi.test.mjs
```

On macOS, skip the Chromium installation and use installed Google Chrome. `PYTHON` defaults to
`python3`. The test bundles the workspace Vue components in memory and starts the existing
[FastAPI example](../../examples/fastapi/app.py) on a random loopback port. The application and
synthetic issuer use separate browser origins. Only the issuer's back-channel endpoints use
the [Python fixture](../../python/tests/conftest.py). No external account or SEER configuration
is needed.

The suite checks redirect and popup sign-in without email, session pickup and replay, protected
API access, logout, denial, and a late callback after cancellation.
