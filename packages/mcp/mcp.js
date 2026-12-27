#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { createManagement, managementOperations, ManagementError } from '@seeridia/authority-management'
import pkg from './package.json' with { type: 'json' }

// Return field definitions for discovery, but never echo invalid keys or supplied values.
function safeSchema(schema) {
  return {
    '~standard': {
      ...schema['~standard'],
      validate(value) {
        const result = schema.safeParse(value)
        return result.success
          ? { value: result.data }
          : { issues: [{ message: 'Invalid management input.' }] }
      },
    },
  }
}

function serverFor(client) {
  const server = new McpServer({ name: 'seer-authority', version: pkg.version })
  for (const { name, description, inputSchema, write, scopes } of managementOperations) {
    const tool = 'seer_' + name.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())
    server.registerTool(
      tool,
      {
        description:
          description +
          (scopes.length ? ' Required scopes: ' + scopes.join(', ') + '.' : '') +
          (write
            ? ' Defaults to preview. Set preview=false only to apply an authorized change. Pending is not completion.'
            : ''),
        inputSchema: safeSchema(inputSchema),
        annotations: { readOnlyHint: !write, destructiveHint: write, openWorldHint: true },
      },
      async (input) => {
        try {
          const result = await client[name](write ? { preview: true, ...input } : input)
          return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }
        } catch (error) {
          const message = error instanceof ManagementError ? error.message : 'Management request failed.'
          return { isError: true, content: [{ type: 'text', text: message }] }
        }
      },
    )
  }
  return server
}

if (process.argv.length === 3 && process.argv[2] === '--help') {
  console.log(
    'authority-mcp · stdio · set SEER_URL and SEER_TOKEN locally. Optional HTTPS mTLS uses SEER_CLIENT_CERT_FILE and SEER_CLIENT_KEY_FILE together. SEER_CA_FILE is optional. No command-line credentials.',
  )
} else {
  try {
    if (process.argv.length !== 2) throw new Error()
    const client = createManagement({ client: 'mcp' })
    serveStdio(() => serverFor(client), {
      onerror: () => console.error('SEER MCP transport error.'),
    })
  } catch (error) {
    console.error(
      error instanceof ManagementError && error.code === 'invalid_tls_configuration'
        ? 'Cannot start SEER MCP. Check local TLS settings and HTTPS origin.'
        : 'Cannot start SEER MCP. Check SEER_URL and SEER_TOKEN. No arguments are accepted.',
    )
    process.exitCode = 1
  }
}
