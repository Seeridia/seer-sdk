# SEER Authority Python SDK

[English](README.md) · [FastAPI 示例](../examples/fastapi/) · [浏览器协议 v1](../contracts/host.md)

**0.2.0 公开预览版** · Python 3.11+ · Apache-2.0

FastAPI 或 Starlette 在站点后端完成 OIDC 登录。浏览器只向同源接口提交表单，通过不透明 Cookie 维持会话。客户端密钥、PKCE 校验串、令牌验证和授权决策均由服务端管理。

## 接入 FastAPI

在 Python 3.11 及以上的虚拟环境中安装 [PyPI 预览版](https://pypi.org/project/seer-authority/0.2.0/)。

```sh
python -m pip install 'seer-authority[fastapi]==0.2.0' uvicorn
```

只使用 Starlette 可装基础包 `seer-authority`。在后端进程中配置下列变量。

| 变量 | 说明 |
| --- | --- |
| `SEER_ISSUER` | 与发现文档中的签发方精确一致，保留路径，例如 `https://issuer.example/api/auth` |
| `SEER_CLIENT_ID` | 机密 Web 客户端 ID |
| `SEER_CLIENT_SECRET` | 通过服务端密钥管理器注入的客户端密钥 |
| `SEER_APP_URL` | 站点完整源，例如 `https://app.example` |
| `SEER_FRAME_ORIGIN` | 同页登录时填写身份中心提供的独立 HTTPS 来源，同时登记站点来源和回调地址。 |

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
| `POST /auth/login` | 可传站内路径 `returnTo`，默认 `/`。可选 `method=github` 或 `passkey`。新登录使原会话和旧事务失效，返回 303。 |
| `GET /auth/callback` | 成功与失败回调都要求精确匹配 `iss` 和浏览器绑定的单用 `state`。整页成功后回到站内路径，其余情况展示脱敏结果页。 |
| `GET /auth/session` | 200 返回 `{"status":"anonymous"}` 或 `{"status":"authenticated","user":{...}}`。公开用户只含 `id`、`displayName` 及可选的 `username`、`avatarUrl`、`email`。 |
| `POST /auth/complete` | 携带 `attempt`。等待中返回 202，成功返回 200 并设置会话 Cookie，待审核返回 403 和公开编号。成功后重读会话。 |
| `POST /auth/cancel` | 携带 `attempt`。幂等返回 204，晚到的回调不能完成登录。 |
| `POST /auth/logout` | 204，撤销本站会话，终止未完成事务并清除 Cookie。其他站点和中心会话保持独立。 |

弹窗模式可直接使用浏览器 SDK。手工接入时，在登录表单附带新的 32 位小写十六进制随机 `attempt`。回调页只向 `seer.auth.<attempt>` 广播 `{type:"ready"}`。原窗口必须携带事务 Cookie 领取结果。通知丢失时可限时轮询，放弃时调用取消接口。弹窗回调本身不会创建会话。

受保护 API 匿名时返回 401，拒绝时返回 403，无法验证时返回 503，正文为 `{"error":code}`。遇到 `attempt_expired` 或 `cancelled` 请重新登录。遇到 `verification_unavailable` 应隐藏受保护数据。会话探测不能代替资源授权。

## 部署边界

- Authlib 构造 PKCE S256 授权请求，使用 `client_secret_basic` 换码。发现文档必须与配置的签发方一致，声明 code、S256、RS256 和 Basic，相关端点与签发方同源。依照 [RFC 9207](https://www.rfc-editor.org/rfc/rfc9207.html) 核对回调签发方，按 [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html) 使用最新 JWKS 验证签名，并检查签发方、受众、授权方、nonce、有效期和 UserInfo 主体。
- 默认只申请 `openid`，按需添加 `profile` 和 `email`，仅展示验证过的邮箱。公开 ID 通过签发方、客户端 ID 和主体标识计算站点专属 HMAC。为了在客户端密钥轮换时保持稳定，请从首次使用起为 `public_id_secret` 配置独立、持久的高熵密钥，并让所有进程共享。
- `SQLiteStore(path)` 支持同一主机多个进程共享一个本地文件。目录、数据库和备份都需保护，其中包含短时登录秘密与个人资料。过期记录无法读取，后续登录会清理它们。请勿使用网络文件系统或让多个副本分别持有独立数据库。
- HTTPS Cookie 限本主机，带有 Secure、HttpOnly 和 SameSite=Lax。默认事务 10 分钟、会话 8 小时，通过 `transaction_ttl_ms` 和 `session_ttl_ms` 调整。本地会话独立于 ID Token 到期时间。有即时撤权要求时，通过授权函数实时核验业务权限。此预览版只实现本站登出。
- 隔离演示须显式传入 `store=MemoryStore(), demo=True`，使用单进程，退出时关闭存储。仅演示模式下的回环地址允许 HTTP，身份中心仍可能要求 HTTPS 回调。`transport` 只用于受信任的隔离测试。

## 验证安装包

在 `python/` 目录执行 `uv run --no-project --python 3.12 python tests/check_dist.py`。脚本构建源码包和 wheel，分别安装到两个临时 uv 环境，检查基础包可单独导入，再针对安装后的 FastAPI 版本运行测试。测试使用进程内身份提供方和临时签名密钥，无需真实账号、线上环境或 JavaScript 依赖。
