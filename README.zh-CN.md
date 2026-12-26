# SEER SDK

[共用文档站](https://authority-docs.seeridia.top/) · [中心源码](https://github.com/Seeridia/seer-authority-oss) · [安装包](https://github.com/Seeridia/seer-sdk/releases) · [English](README.md)

当前为 0.1 公开预览。要先试用，在中心仓库运行 `npm ci --ignore-scripts`、`npx --no-install playwright install chromium` 和 `npm run demo:sso`，体验 Blog 与 Notes 的单点登录。

接入已有站点时，先在中心分别登记开发和生产环境，精确填写应用的 `/auth/callback`。在服务端设置 SEER_ISSUER、SEER_APP_URL、SEER_CLIENT_ID、SEER_CLIENT_SECRET。客户端默认只访问本站 `/auth`。整页表单无需 JS，弹窗只通知进度，登录成功由本站会话确认。邮箱可以为空。绑定本地用户请使用签发方与主体的组合，管理员权限仍由应用决定。

- 浏览器支持[原生 JS](packages/browser)、[React](packages/react)、[Vue](packages/vue) 和 [Svelte](packages/svelte)。
- 服务端可用 [Node.js、Express、Fastify、Hono](packages/server)，也可以使用 [Starlette 与 FastAPI](python/README.zh-CN.md)。
- 全栈项目分别参考 [Next.js](examples/next) 和 [Nuxt](examples/nuxt)。
- 有额外准入要求时，请使用[服务端 mTLS 适配器](packages/admission)，核验失败拒绝访问。身份登记和管理会话分开处理。
- [CLI](packages/cli) 默认预览文件变更，`doctor` 只做只读检查。生产使用 HTTPS 与持久化存储，代理保留 Origin，不记录登录查询参数。

9 个 npm 包均已发布。请指定版本 `0.1.0` 或预览标签 `next`。安装命令与离线安装方式见[发行说明](docs/release.md)。验证命令见[英文首页](README.md#verify-from-source)。测试使用合成用户和一次性数据库。发现安全问题请走[私密报告](SECURITY.md)。
