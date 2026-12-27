# @seeridia/authority-admission

Public preview 0.3.0 · [App access](https://authority-docs.seeridia.top/en/access/) · [SDK guide](https://authority-docs.seeridia.top/en/sdk/?version=0.3.0) · [应用访问](https://authority-docs.seeridia.top/access/)

Optional server-only mTLS adapter for applications with a registered service identity and the SEER enhanced admission policy. Use Node.js 24+ and the matching server SDK.

```js
import { createAdmission } from '@seeridia/authority-admission'
import { createAuth } from '@seeridia/authority-server'
const admission = createAdmission({ serviceOrigin, serviceKey, cert, key, ca })
const auth = createAuth({ store, admission, authorize })
```

Read PEM values from protected files. Do not pass paths in place of the PEMs. The service origin is a separate HTTPS origin with no path or trailing slash. Treat any verification exception as unavailable. Never fall back to standard mode. If your application maintains a revocation index, call `admission.drainNotices(invalidate)` periodically. An idempotent invalidate function must durably invalidate the access ID before returning. Notices supplement, never replace, online checks.

Test allowed and denied requests, an unavailable service, logout and revocation with an existing session. Confirm the result on protected routes before promising a revocation deadline. Same-page sign-in does not change these checks. Keep the admission service separate from the browser frame origin.

中文 · 仅增强客户端使用。按请求实时复核，不将服务凭据交给前端。通知仅在本地处理成功后才确认。禁止新登录和已结束现有会话需分别核实。
