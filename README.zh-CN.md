# SEER SDK

[共用文档站](https://authority-docs.seeridia.top/) · [中心源码](https://github.com/Seeridia/seer-authority) · [安装包](https://github.com/Seeridia/seer-sdk/releases) · [English](README.md)

**SEER SDK 0.5.0** 支持整页、弹窗和同页登录。可先运行 [Blog 与 Notes 本地演示](https://authority-docs.seeridia.top/start/)，再按[快速开始](https://authority-docs.seeridia.top/quickstarts/?version=0.5.0)选择前后端组合，查看对应示例和已验证范围。

0.5.0 的管理客户端使用 SEER Authority v0.2.0 的接口。请先升级服务端，登录和会话接口保持不变。[管理 API 与本地 MCP](#私网管理与-mcp)。可从 [npm](https://www.npmjs.com/package/@seeridia/authority/v/0.5.0) 或 [PyPI](https://pypi.org/project/seer-authority/0.5.0/) 安装。npm 预览版使用 `next` 标签，自动化脚本建议固定为 `0.5.0`。

[选择 SDK](https://authority-docs.seeridia.top/sdk/?version=0.5.0) · [登录按钮](https://authority-docs.seeridia.top/components/?version=0.5.0) · [会话 API](https://authority-docs.seeridia.top/reference/?version=0.5.0) · [排查问题](https://authority-docs.seeridia.top/troubleshooting/)

## 接入已有应用

1. 开发和生产各登记独立客户端，精确填写回调地址，例如 `https://blog.example.com/auth/callback`。默认只请求 `openid`，按需增加 `profile` 或 `email`。
2. 在服务端设置 `SEER_ISSUER`（保留签发方路径）、`SEER_APP_URL`（本站来源）、`SEER_CLIENT_ID` 和 `SEER_CLIENT_SECRET`。密钥只交给服务端保管。生产使用 HTTPS 和持久化存储。
3. 按 [React + Express](https://authority-docs.seeridia.top/quickstarts/?pair=react-express&version=0.5.0) 或对应框架的教程挂载同源 `/auth`。代理保留 Origin 和各条 Set-Cookie，关闭登录查询参数日志。
4. 登录后重新读取 `/auth/session`，仅在本站返回 `authenticated` 后恢复操作。用签发方和主体的组合关联账户，邮箱可能为空。每个业务接口都要单独检查权限。

- 浏览器支持[原生 JS](packages/browser)、[React](packages/react)、[Vue](packages/vue) 和 [Svelte](packages/svelte)。
- 服务端可用 [Node.js、Express、Fastify、Hono](packages/server)，也可以使用 [Starlette 与 FastAPI](python/README.zh-CN.md)。
- 全栈项目分别参考 [Next.js](examples/next) 和 [Nuxt](examples/nuxt)。
- 有额外准入要求时，请使用[服务端 mTLS 适配器](packages/admission)，核验失败拒绝访问。身份登记和管理会话分开处理。
- [CLI](packages/cli) 默认只预览后端文件，`doctor --offline` 只检查本地配置。

## 私网管理与 MCP

**管理 API 兼容性。** 新版管理客户端面向统一的 SEER Authority v0.2.0 及以上版本。仍使用旧托管模式管理 API 的用户，请固定现有 SDK、CLI 和 MCP 版本，等服务端升级后再切换。前后端普通登录的调用方式不变。

在项目中执行 `npm install -D --save-exact @seeridia/create-authority@0.5.0` 安装 CLI。连接私网后，为客户端单独创建个人访问令牌，优先使用限定应用的只读权限。将 `SEER_URL` 设为可信来源，例如 `https://authority.private.example`，通过本地密钥管理器注入 `SEER_TOKEN`。令牌仅交给本机受信任的进程，切勿写进浏览器、命令行参数、日志或项目文件。

```sh
npx create-authority management get-identity
npx create-authority management get-permissions
npx create-authority management list-apps --limit 10
npx create-authority mcp config
```

用 `npx -y @seeridia/authority-mcp@0.5.0` 启动[本机 MCP 服务](https://authority-docs.seeridia.top/management/mcp/)。CLI 输出的来源和令牌均为占位符，请在客户端安全配置中填入私网来源并引用令牌。

**自托管私网入口默认要求双向 TLS。** 四端启动时都从本机环境读取 PEM 文件路径。成对设置 `SEER_CLIENT_CERT_FILE`（客户端证书链）和 `SEER_CLIENT_KEY_FILE`（对应私钥）。服务端使用私有 CA 时再设 `SEER_CA_FILE`，也可在单向 HTTPS 下单独设置。普通 HTTPS 使用默认信任库时三项均留空不设置。启用这些设置时，即使连接本机也必须使用 HTTPS。客户端始终验证服务端主机名，管理权限仍由令牌决定。路径和 PEM 内容都不要写进参数、日志或共享配置。

每个应用登记一个精确的 HTTPS 回调地址。创建时可选填 `scopes`、`environment` 和 `policy`，之后可更新 `policy`。SDK 原样提交一次，详见[应用契约](packages/management#application-contract)。

[TypeScript](packages/management)、[Python](python/README.zh-CN.md#私网管理)、[CLI](packages/cli#private-management) 和 [stdio MCP](packages/mcp) 支持管理契约的全部 35 个操作。CLI 和 MCP 的写命令默认预览，直接调用 SDK 时需显式指定预览。收到 `state: "pending"` 后，由持有人在控制台确认，再使用同一令牌查询操作状态。详见[管理 API](https://authority-docs.seeridia.top/management/)、[接口参考](https://authority-docs.seeridia.top/management/api/)和 [MCP 接入](https://authority-docs.seeridia.top/management/mcp/)。

## 同页登录

**开发版** · [浏览器 SDK](packages/browser#embedded-sign-in) 在同一个登录框中提供 SEER 账户和应用允许的外部入口。点击 GitHub、Google 或学校 OIDC 入口才会打开独立弹窗。自定义快捷按钮可调用 `client.getConnections()`。Node.js、Python 和旧版兼容行为见[同源协议](contracts/host.md#application-connections)。

使用同一版浏览器组件、服务端和支持同页登录的身份中心。登记精确的父页面来源和回调地址，应用后端的 `SEER_FRAME_ORIGIN` 只填一个独立 HTTPS 来源。私网应用必须选私网登录框，公网登录框不能提供私网证明。详见[服务端检查清单](packages/server#embedded-sign-in)。

使用 CLI 的 `--frontend` 选择 HTML、React、Vue 或 Svelte，`--framework` 选择后端，`--embedded` 启用同页登录示例。注入环境变量后，运行 CLI 的 `doctor --offline --embedded` 检查服务端配置。

从 0.4.0 起，登录组件支持 `layout` 和 `theme`。独立卡片用 `full`，窄栏用 `compact`，已有容器用 `borderless`。主题可选 `auto`、`light`、`dark`。这些选项只控制宿主页的组件，跨域登录框由身份中心渲染。使用 0.3.0 时请省略这两个参数。

让文章和草稿留在原页，只在隔离页面中输入 SEER 凭据。若快捷入口不可用，提供[登录原账户的帮助](https://authority-docs.seeridia.top/identity/#availability)。弹窗受阻时允许原地重试。取消后检查草稿和焦点，超时或结果未确认时重新读取本站会话。

开发和生产环境分别验证允许、拒绝、换号、退出和撤权。用受保护接口核对结果。已禁止新登录时，现有会话是否失效仍需应用确认。

## 发行与验证

本次预览包含 11 个 npm 包及 Python 包，沿用 `next` 预览标签。安装命令与离线安装方式见[发行说明](docs/release.md)。验证命令见[英文首页](README.md#verify-from-source)。测试使用合成用户和一次性数据库。发现安全问题请走[私密报告](SECURITY.md)。
