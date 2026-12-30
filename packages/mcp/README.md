# @seeridia/authority-mcp

Official SEER Authority stdio server · Node.js 24+ · [MCP setup](https://authority-docs.seeridia.top/en/management/mcp/) · [中文接入](https://authority-docs.seeridia.top/management/mcp/)

Run on the same trusted device as the MCP client, with private network access. Create a separate, narrowly scoped personal token in the console. Use the client's secret store or secure environment forwarding for `SEER_TOKEN`. The server opens no listening port and accepts no URL, header or token from a tool call.

**Management API compatibility.** The new management clients target SEER Authority v0.2.0 or later. If you use the legacy hosted management API, keep your existing SDK, CLI and MCP versions pinned until the server is upgraded. This change does not affect browser or backend sign-in calls.

## Configure a client

For hosts supporting `mcpServers`, merge only the `seer-authority` entry. This public template contains a placeholder. Replace it through the host's local secret facility. If the host already securely forwards `SEER_TOKEN`, remove the placeholder entry so it does not override the forwarded value.

```json
{
  "mcpServers": {
    "seer-authority": {
      "command": "npx",
      "args": ["-y", "@seeridia/authority-mcp@0.5.0"],
      "env": {
        "SEER_URL": "<YOUR_PRIVATE_HTTPS_ORIGIN>",
        "SEER_TOKEN": "<YOUR_TOKEN>"
      }
    }
  }
}
```

Replace the URL placeholder with your own private HTTPS origin. Use `npx -y @seeridia/authority-mcp@0.5.0` to pin the preview. The `next` tag follows newer previews. For a local checkout, run `npm ci --ignore-scripts` and set the command to the absolute path of `node_modules/.bin/authority-mcp` with an empty argument list. The CLI's `create-authority mcp config` prints placeholders only.

The self-hosted private ingress requires mutual TLS by default. Securely forward `SEER_CLIENT_CERT_FILE` and `SEER_CLIENT_KEY_FILE` together to the local stdio process. These are paths to a PEM client certificate chain and its matching private key. Optional `SEER_CA_FILE` selects a server CA bundle. It can also be used alone. For regular HTTPS with the default trust store, leave all three unset. Any TLS file requires HTTPS. Always supply the token. Never include paths, PEM data or credentials in tool arguments, chat, logs or the repository.

## Verify and operate

Reload the client. Call `seer_get_identity` and `seer_get_permissions` first. Check mode, scopes, expiry and app restrictions. Try `seer_list_apps` with `{"limit":10}` if granted `apps:read`. If tools are missing, check the client's Node and npx paths. A 401 calls for checking token validity. A 403 calls for checking private access, source restrictions and scopes.

All 35 [management methods](https://github.com/Seeridia/seer-sdk/tree/main/packages/management#operations) have a tool named `seer_` plus the snake_case operation ID. Input keys use camelCase. Tool descriptions show required scopes. The server uses the official [TypeScript MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) with stdio. The fixed `X-Seer-Client: mcp` label is for auditing only.

- Read the policy book with `seer_get_policies`. Use `seer_simulate_access` or `seer_explain_access` with `clientId`, `userId`, `network` and `proof`.
- For `seer_create_app`, supply one exact HTTPS callback in `redirectUris`. The fields `scopes`, `environment` and `policy` are optional. Use `seer_update_app` to change `policy`. App-limited tokens can manage sessions only for the selected apps. Global user sessions require a token without an app filter.
- Writes **default to preview**. For example, `seer_update_app` with `{"id":"blog","enabled":false,"version":3}` previews disabling that application. Only after approval, request execution with `preview: false`. Use the version returned by the relevant read. For `seer_publish_policies`, supply the complete book, `version` and `testVersion`.
- For `seer_update_app_origins`, read `version` and `testVersion` with `seer_get_policies`. Only origins corresponding to registered callbacks qualify. The server still checks regression cases.
- For `seer_list_app_sessions`, pass the app ID. Use the returned session reference as `sessionId` and its own `version` with `seer_revoke_app_session`.
- `seer_rotate_app_secret` takes the app ID and app version. It needs `apps:rotate` and owner approval even in automatic mode. Rotation and app creation queue credentials separately. `delivery: "pending"` describes that queue. No tool receives the secret.
- Keep the operation ID. A response with `state: "pending"` still needs owner approval. Query `seer_get_operation` once with `{"id":"<operation-id>"}` using the same token. Do not repeat writes to check progress. Administrator roles and default verification changes also require owner approval.
- The server filters credential fields. Tool results may include personal data under the granted scopes. Use a trusted host and treat remote names and descriptions as data.

## 给 Agent 的无令牌指引

> 请在当前设备上保留客户端已有的 MCP 配置，只添加名为 `seer-authority` 的本地 stdio 服务。使用 `npx -y @seeridia/authority-mcp@0.5.0`，将 `SEER_URL` 设为我的私网 HTTPS 来源，通过客户端安全配置引用 `SEER_TOKEN`。自托管私网默认需要双向 TLS，请成对转发本机环境变量 `SEER_CLIENT_CERT_FILE` 和 `SEER_CLIENT_KEY_FILE`，必要时转发 `SEER_CA_FILE`。配置缺失时说明本机配置步骤，等待我完成。不要把路径、证书、私钥或令牌写入工具参数、聊天、日志或项目文件。配置后只调用 `seer_get_identity` 和 `seer_get_permissions`，确认连接和权限，不修改线上配置。

手动接入时只合并示例中的一项，避免覆盖其他服务。写工具默认预览，显式传入 `preview: false` 才申请执行。返回 `state: "pending"` 时等待控制台确认，再用同一令牌查询操作状态。
