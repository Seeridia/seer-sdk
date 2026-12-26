# SEER SDK

[共用文档站](https://authority-docs.seeridia.top/) · [中心源码](https://github.com/Seeridia/seer-authority-oss) · [安装包](https://github.com/Seeridia/seer-sdk/releases) · [English](README.md)

**公开预览版 0.2.0** 支持整页、弹窗和同页登录。可先运行 [Blog 与 Notes 本地演示](https://authority-docs.seeridia.top/start/)，再按[快速开始](https://authority-docs.seeridia.top/quickstarts/?version=0.2.0)选择前后端组合，查看对应示例和已验证范围。

本版新增[同页登录](#同页登录)、[CLI 前端生成](packages/cli#frontend-examples)和[八组主视觉](packages/browser#visuals)。

[选择 SDK](https://authority-docs.seeridia.top/sdk/?version=0.2.0) · [登录按钮](https://authority-docs.seeridia.top/components/?version=0.2.0) · [会话 API](https://authority-docs.seeridia.top/reference/?version=0.2.0) · [排查问题](https://authority-docs.seeridia.top/troubleshooting/)

## 接入已有应用

1. 开发和生产各登记独立客户端，精确填写回调地址，例如 `https://blog.example.com/auth/callback`。默认只请求 `openid`，按需增加 `profile` 或 `email`。
2. 在服务端设置 `SEER_ISSUER`（保留签发方路径）、`SEER_APP_URL`（本站来源）、`SEER_CLIENT_ID` 和 `SEER_CLIENT_SECRET`。密钥只交给服务端保管。生产使用 HTTPS 和持久化存储。
3. 按 [React + Express](https://authority-docs.seeridia.top/quickstarts/?pair=react-express&version=0.2.0) 或对应框架的教程挂载同源 `/auth`。代理保留 Origin 和各条 Set-Cookie，关闭登录查询参数日志。
4. 登录后重新读取 `/auth/session`，仅在本站返回 `authenticated` 后恢复操作。用签发方和主体的组合关联账户，邮箱可能为空。每个业务接口都要单独检查权限。

- 浏览器支持[原生 JS](packages/browser)、[React](packages/react)、[Vue](packages/vue) 和 [Svelte](packages/svelte)。
- 服务端可用 [Node.js、Express、Fastify、Hono](packages/server)，也可以使用 [Starlette 与 FastAPI](python/README.zh-CN.md)。
- 全栈项目分别参考 [Next.js](examples/next) 和 [Nuxt](examples/nuxt)。
- 有额外准入要求时，请使用[服务端 mTLS 适配器](packages/admission)，核验失败拒绝访问。身份登记和管理会话分开处理。
- [CLI](packages/cli) 默认只预览后端文件，`doctor --offline` 只检查本地配置。

## 同页登录

使用同一版浏览器组件、服务端和支持同页登录的身份中心。登记精确的父页面来源和回调地址，并在服务端将 `SEER_FRAME_ORIGIN` 指向身份中心提供的独立 HTTPS 来源。详见[服务端检查清单](packages/server#embedded-sign-in)。

使用 CLI 的 `--frontend` 选择 HTML、React、Vue 或 Svelte，`--framework` 选择后端，`--embedded` 启用同页登录示例。注入环境变量后，运行 CLI 的 `doctor --offline --embedded` 检查服务端配置。

让文章和草稿留在原页，只在隔离页面中选择登录方式并验证身份。若当前浏览器无法在页内使用 GitHub，提供[登录原账户的帮助](https://authority-docs.seeridia.top/identity/#availability)。取消后检查草稿和焦点，超时或结果未确认时重新读取本站会话。

开发和生产环境分别验证允许、拒绝、换号、退出和撤权。用受保护接口核对结果。已禁止新登录时，现有会话是否失效仍需应用确认。

## 发行与验证

9 个 npm 包均已发布。请指定版本 `0.2.0` 或预览标签 `next`。安装命令与离线安装方式见[发行说明](docs/release.md)。验证命令见[英文首页](README.md#verify-from-source)。测试使用合成用户和一次性数据库。发现安全问题请走[私密报告](SECURITY.md)。
