# SEER Authority Python SDK

[English](README.md) · [FastAPI 示例](../examples/fastapi/) · [浏览器协议 v1](../contracts/host.md)

**0.5.0 公开预览版** · Python 3.11+ · Apache-2.0

FastAPI 或 Starlette 在站点后端完成 OIDC 登录。浏览器只向同源接口提交表单，通过不透明 Cookie 维持会话。客户端密钥、PKCE 校验串、令牌验证和授权决策均由服务端管理。

## 私网管理

**管理 API 兼容性。** 新版管理客户端面向统一的 SEER Authority v0.2.0 及以上版本。仍使用旧托管模式管理 API 的用户，请固定现有 SDK、CLI 和 MCP 版本，等服务端升级后再切换。前后端普通登录的调用方式不变。

异步管理客户端无需安装 FastAPI。将 `SEER_URL` 设为私网管理来源，例如 `https://authority.private.example`，再通过本地密钥管理器注入专用的 `SEER_TOKEN`。首次使用只授予所需应用的读取权限，令牌和响应正文不要写入日志。

自托管私网入口默认使用双向 TLS。在创建 `ManagementClient()` 前，同时设置 `SEER_CLIENT_CERT_FILE` 和 `SEER_CLIENT_KEY_FILE`，分别指向本机的 PEM 客户端证书链和对应私钥。可选的 `SEER_CA_FILE` 指向服务端 CA 信任包，也可在单向 HTTPS 下单独使用。普通 HTTPS 使用默认信任库时请取消这三项设置。配置任一项后，即使连接本机也必须使用 HTTPS。客户端会验证服务端证书和主机名，管理请求仍需要令牌。更换文件后重新创建客户端。不要在参数或日志中写入路径和文件内容。

`create_app` 必须提供 `name`、`application` 和仅含一个 HTTPS 回调地址的 `redirect_uris`。可选填 `environment`、`scopes` 和 `policy`。`update_app` 也可修改 `policy`。SDK 不会自动补齐范围或删减参数重试。`get_app` 返回 `environment`，`purpose` 为 `reader` 或 `admin`。写入回归测试的 `expected` 仅允许 `allow`、`deny`、`verify`，模拟和解释仍可能返回 `unknown`。

```python
import asyncio
from seer_authority import ManagementClient

async def main():
    api = ManagementClient()
    identity = await api.get_identity()
    permissions = await api.get_permissions()
    page = await api.list_apps(limit=10)
    if page["nextCursor"]:
        page = await api.list_apps(limit=10, cursor=page["nextCursor"])

asyncio.run(main())
```

[管理 API](https://authority-docs.seeridia.top/management/api/) 的 35 个操作均可用。方法名和顶层参数使用下划线命名，策略文档和响应保留原 JSON 字段。客户端自动追加 `/api/management/v1`，非本机地址必须使用 HTTPS，拒绝重定向。

写操作默认申请执行，先传 `preview=True` 做预览。创建以外的变更必须带版本号，组成员和用户设备会话变更使用用户版本，`update_tests` 使用测试版本。每次写入自动生成 UUID，也可指定 `idempotency_key`。收到 `state: "pending"` 时由持有人在控制台确认，再用同一令牌调用 `await api.get_operation(result["operationId"])` 查询。失败不会自动重试，`ManagementError` 只提供错误码、状态码、请求标识和可重试标志。

使用 `update_app_origins("blog", origins=["https://blog.example"], version=9, test_version=2, preview=True)` 更新嵌入来源，两个版本号都来自 `get_policies()`。服务端核对已登记的回调来源并执行回归校验。

`rotate_app_secret("blog", version=3, preview=True)` 使用应用版本。轮换需要独立的 `apps:rotate` 权限，即使开启自动模式也需要本人确认。确认后的 `delivery: "pending"` 表示凭据已进入独立交付队列。创建应用也可能触发该队列，接口不会返回密钥。

用 `await api.list_app_sessions("blog", limit=10)` 读取应用会话，再传入目标行的引用和版本号，例如 `await api.revoke_app_session("blog", row["id"], version=row["version"], preview=True)`。

限定应用的令牌可通过 `sessions:read` 和 `sessions:revoke` 管理所选应用的会话。全局用户设备会话接口要求未限定应用的令牌。各操作按状态码校验成功响应，缺字段或类型错误会抛出 `ManagementError`，错误码为 `invalid_response`。

## 接入 FastAPI

在 Python 3.11 及以上的虚拟环境中安装 [PyPI 预览版](https://pypi.org/project/seer-authority/0.5.0/)。

```sh
python -m pip install 'seer-authority[fastapi]==0.5.0' uvicorn
```

只使用 Starlette 可装基础包 `seer-authority`。在后端进程中配置下列变量。

| 变量 | 说明 |
| --- | --- |
| `SEER_ISSUER` | 与发现文档中的签发方精确一致，保留路径，例如 `https://issuer.example/api/auth` |
| `SEER_CLIENT_ID` | 机密 Web 客户端 ID |
| `SEER_CLIENT_SECRET` | 通过服务端密钥管理器注入的客户端密钥 |
| `SEER_APP_URL` | 站点完整源，例如 `https://app.example` |
| `SEER_FRAME_ORIGIN` | 同页登录时只填一个独立 HTTPS 来源，私网应用选私网登录框。另行登记站点来源和回调地址。 |

为上述站点登记精确回调地址 `https://app.example/auth/callback`。先挂载认证路由，再注册通配路由。把数据库文件放在已存在、仅服务账号可写的本地私有目录。

```python
from typing import Annotated

from fastapi import Depends, FastAPI
from seer_authority import Session, SQLiteStore, create_auth

app = FastAPI()
auth = create_auth(store=SQLiteStore("sessions.sqlite"), scopes=["profile"])
auth.install(app)

@app.get("/api/me")
async def me(session: Annotated[Session, Depends(auth.require_session)]):
    return session["user"]
```

整页登录只需要普通 HTML 表单。

```html
<form method="post" action="/auth/login">
  <input type="hidden" name="returnTo" value="/account">
  <button>登录</button>
</form>
```

前后端使用同一个源。反向代理应保留外部 Host 和协议，只接受可信代理提供的转发信息。访问日志和链路追踪中应去掉回调查询串、请求正文和 Cookie。示例用 `uvicorn --no-access-log` 启动。

## Starlette 与权限控制

Starlette 应用也通过 `auth.install(app)` 接入。在路由中调用 `await auth.get_session(request)` 读取可选会话，调用 `await auth.require_session(request)` 保护接口。安装时会注册统一的 JSON 异常处理器。

服务端会话包含 `issuer`、`subject`、`user` 和以 Unix 毫秒表示的绝对到期时间 `expiresAt`。业务账号按 **签发方和主体标识的组合** 关联。邮箱、用户名和头像可能缺失或改变。

```python
from seer_authority import Review, SQLiteStore, create_auth

async def authorize(request, session):
    # accounts 代表应用自己的身份和权限仓库。
    account = await accounts.lookup(session["issuer"], session["subject"])
    if account is None:
        return False
    if account.pending:
        return Review(account.public_reference)
    return account.enabled

auth = create_auth(store=SQLiteStore("sessions.sqlite"), authorize=authorize)
```

授权函数可为同步或异步，入参为 `(request, session)`。只有返回 `True` 才允许访问。验证登录、弹窗最终领取和后续已登录会话读取时都会检查，请保持操作幂等。业务系统负责保存登记记录。登录时返回 `Review` 只公开符合 `[A-Za-z0-9_-]{1,128}` 的审核编号，不签发会话。授权异常返回 503。

资源级权限可使用 `Depends(auth.require_permission(can_edit))`，Starlette 可直接调用 `await auth.require_permission(can_edit)(request)`。业务写操作仍需独立验证资源所属关系和防跨站请求伪造措施。

## 站内协议

可用 `base_path="/api/auth"` 更改路由前缀，同时调整浏览器端的 `basePath` 和中心登记的回调地址。所有 POST 要求 `Origin` 精确等于站点源，使用 URL 编码表单。登出也接受空 POST。协议响应均私有且禁用缓存。

| 接口 | 行为 |
| --- | --- |
| `GET /auth/connections` | 不接受查询参数。返回当前应用的公开连接，例如 `{"connections":[{"id":"campus","label":"学校账户"}]}`。 |
| `POST /auth/login` | 可传站内路径 `returnTo`，默认 `/`。可选 `method` 为列表中的 ID 或 `passkey`。新登录使原会话和旧事务失效，返回 303。 |
| `GET /auth/callback` | 成功与失败回调都要求精确匹配 `iss` 和浏览器绑定的单用 `state`。整页成功后回到站内路径，其余情况展示脱敏结果页。 |
| `GET /auth/session` | 200 返回 `{"status":"anonymous"}` 或 `{"status":"authenticated","user":{...}}`。公开用户只含 `id`、`displayName` 及可选的 `username`、`avatarUrl`、`email`。 |
| `POST /auth/complete` | 携带 `attempt`。等待中返回 202，成功返回 200 并设置会话 Cookie，待审核返回 403 和公开编号。成功后重读会话。 |
| `POST /auth/cancel` | 携带 `attempt`。幂等返回 204，晚到的回调不能完成登录。 |
| `POST /auth/logout` | 204，撤销本站会话，终止未完成事务并清除 Cookie。其他站点和中心会话保持独立。 |

弹窗模式可直接使用浏览器 SDK。手工接入时，在登录表单附带新的 32 位小写十六进制随机 `attempt`。回调页只向 `seer.auth.<attempt>` 广播 `{type:"ready"}`。原窗口必须携带事务 Cookie 领取结果。通知丢失时可限时轮询，放弃时调用取消接口。弹窗回调本身不会创建会话。

受保护 API 匿名时返回 401，拒绝时返回 403，无法验证时返回 503，正文为 `{"error":code}`。遇到 `attempt_expired` 或 `cancelled` 请重新登录。遇到 `verification_unavailable` 应隐藏受保护数据。会话探测不能代替资源授权。

开发版可用 `await auth.get_connections()` 获取 `list[Connection]` 来渲染快捷按钮。后端会复核列表，再把选中的 ID 传给 `seer_method`。显式空列表表示禁用全部外部快捷登录。旧版返回 404 时，公开列表为空，原有 GitHub 提示仍可用。查询被拒绝或返回格式异常时抛出 `AuthError`。避免写死入口或跨应用复用缓存。

同页模式下，选择 SEER 账户才提交 `mode=embedded`，不传 `method`。外部入口打开独立弹窗，传连接 ID，省略 `mode`。旧版后端或身份中心没有列表接口时直接打开原登录框。保留草稿，弹窗受阻时留在当前页面，完成后核对本站会话与领取结果中的用户 ID。

## 部署边界

- Authlib 构造 PKCE S256 授权请求，使用 `client_secret_basic` 换码。发现文档必须与配置的签发方一致，声明 code、S256、RS256 和 Basic，相关端点与签发方同源。依照 [RFC 9207](https://www.rfc-editor.org/rfc/rfc9207.html) 核对回调签发方，按 [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html) 使用最新 JWKS 验证签名，并检查签发方、受众、授权方、nonce、有效期和 UserInfo 主体。
- 默认只申请 `openid`，按需添加 `profile` 和 `email`，仅展示验证过的邮箱。公开 ID 通过签发方、客户端 ID 和主体标识计算站点专属 HMAC。为了在客户端密钥轮换时保持稳定，请从首次使用起为 `public_id_secret` 配置独立、持久的高熵密钥，并让所有进程共享。
- `SQLiteStore(path)` 支持同一主机多个进程共享一个本地文件。目录、数据库和备份都需保护，其中包含短时登录秘密与个人资料。过期记录无法读取，后续登录会清理它们。请勿使用网络文件系统或让多个副本分别持有独立数据库。
- HTTPS Cookie 限本主机，带有 Secure、HttpOnly 和 SameSite=Lax。默认事务 10 分钟、会话 8 小时，通过 `transaction_ttl_ms` 和 `session_ttl_ms` 调整。本地会话独立于 ID Token 到期时间。有即时撤权要求时，通过授权函数实时核验业务权限。此预览版只实现本站登出。
- 隔离演示须显式传入 `store=MemoryStore(), demo=True`，使用单进程，退出时关闭存储。仅演示模式下的回环地址允许 HTTP，身份中心仍可能要求 HTTPS 回调。`transport` 只用于受信任的隔离测试。

## 验证安装包

在 `python/` 目录执行 `uv run --no-project --python 3.12 python tests/check_dist.py`。脚本构建源码包和 wheel，分别安装到两个临时 uv 环境，检查基础包可单独导入，再针对安装后的 FastAPI 版本运行测试。测试使用进程内身份提供方和临时签名密钥，无需真实账号、线上环境或 JavaScript 依赖。
