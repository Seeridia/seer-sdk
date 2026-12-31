# FastAPI example · FastAPI 示例

[Python SDK](../../python/README.md) · [中文接入指南](../../python/README.zh-CN.md)

## English

Run the following commands from this directory. Set `SEER_ISSUER`, `SEER_CLIENT_ID`, `SEER_CLIENT_SECRET` and `SEER_APP_URL` in the server process using a dedicated test client. Register `{SEER_APP_URL}/auth/callback` exactly and enable `openid profile`. Use a trusted local HTTPS proxy when your test issuer requires HTTPS. The proxy must preserve the public Host and scheme. Do not log callback queries.

```sh
uv venv --python 3.12
uv pip install '../../python[fastapi]' uvicorn
.venv/bin/uvicorn app:create_demo --factory --host 127.0.0.1 --port 8000 --no-access-log
```

`create_demo` uses a private in-memory store and one worker. It still runs the real OIDC code exchange. For direct HTTP on loopback, set `SEER_APP_URL=http://127.0.0.1:8000` only if the test issuer accepts it. To keep sessions across restarts, use HTTPS and set `SEER_SQLITE_PATH` to a writable file in a private local directory, then run the following command.

```sh
.venv/bin/uvicorn app:create_app --factory --host 127.0.0.1 --port 8000 --no-access-log
```

Open the configured site URL. `/api/me` initially returns 401. Sign in from the home page, follow the issuer's consent screen and open the profile link. The endpoint shows only a public ID and display name. Sign out and verify that `/api/me` again returns 401. Logout affects only this application. For external shortcuts, use the [browser SDK](../../packages/browser/) with the same routes, including `GET /auth/connections`.

## 中文

在本目录执行上面的安装和启动命令。为独立的测试客户端配置服务端变量 `SEER_ISSUER`、`SEER_CLIENT_ID`、`SEER_CLIENT_SECRET`、`SEER_APP_URL`，登记精确回调地址 `{SEER_APP_URL}/auth/callback` 并允许 `openid profile`。如果测试中心要求 HTTPS，请通过可信的本地 HTTPS 代理访问，保留外部 Host 和协议，关闭回调查询串日志。

`create_demo` 使用单进程隔离内存存储，仍然执行真实 OIDC 换码。只有测试中心允许 HTTP 回环回调时，才可直接使用 `SEER_APP_URL=http://127.0.0.1:8000`。需要跨重启保留会话时，使用 HTTPS，将 `SEER_SQLITE_PATH` 指向私有本地目录中的可写文件，改用 `app:create_app` 启动。

打开配置的站点地址。未登录时访问 `/api/me` 应返回 401。从首页完成登录与同意后，个人资料接口只返回公开 ID 和显示名。退出本站后再次访问应恢复为 401。外部快捷登录可使用[浏览器 SDK](../../packages/browser/) 调用同一组接口，包括 `GET /auth/connections`。
