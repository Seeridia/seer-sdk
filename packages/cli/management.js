import { parseArgs } from 'node:util'
import { createManagement, managementOperations, ManagementError } from '@seeridia/authority-management'
import pkg from './package.json' with { type: 'json' }

const mcpPackage = '@seeridia/authority-mcp@' + pkg.version
const tlsHelp =
  'For private mTLS, set SEER_CLIENT_CERT_FILE and SEER_CLIENT_KEY_FILE together. SEER_CA_FILE is optional. Use local PEM files and HTTPS only.'
const kebab = (name) => name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
const commands = new Map(managementOperations.map((op) => [kebab(op.name), op]))
const usage = `create-authority management <command> [--input -] [--preview | --apply]
Set SEER_URL and SEER_TOKEN locally. Use --input - to read a JSON object from stdin.
${tlsHelp}
Simple fields also accept --kebab-case value. Writes default to preview. Use --apply to request a change.
Examples:
  create-authority management get-identity
  create-authority management get-permissions
  create-authority management list-apps --limit 10
  create-authority management get-operation --id OPERATION_ID
  create-authority management publish-policies --input - --preview
Commands:
${[...commands].map(([name, op]) => '  ' + name + (op.write ? ' [write]' : '') + '  ' + op.description).join('\n')}`

function mcp(args) {
  if (args.length === 1 && args[0] === 'config') {
    // This is a public template. Never interpolate values from the user's environment.
    console.log(
      JSON.stringify(
        {
          mcpServers: {
            'seer-authority': {
              command: 'npx',
              args: ['-y', mcpPackage],
              env: { SEER_URL: '<YOUR_PRIVATE_HTTPS_ORIGIN>', SEER_TOKEN: '<YOUR_TOKEN>' },
            },
          },
        },
        null,
        2,
      ),
    )
  } else if (!args.length || (args.length === 1 && ['--help', 'install'].includes(args[0]))) {
    console.log(`Connect to the private network. Use Node.js 24+ and npx -y ${mcpPackage} over stdio.
Run create-authority mcp config to print a placeholder template. Merge only seer-authority into mcpServers.
Replace SEER_URL with your exact private HTTPS origin. Supply SEER_TOKEN using the client's local secret settings.
${tlsHelp}
Reload the client and call seer_get_identity and seer_get_permissions to verify read access.
This command prints instructions only and does not edit your configuration.`)
  } else throw new Error()
}

async function stdinObject() {
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.byteLength
    if (size > 2 * 1024 * 1024) throw new Error()
    chunks.push(chunk)
  }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error()
  return input
}

export async function management([command, ...args]) {
  try {
    if (command === 'mcp') return mcp(args)
    if (!args.length || args[0] === '--help') return console.log(usage)
    const op = commands.get(args.shift())
    if (!op) throw new Error()
    const fields = Object.keys(op.inputSchema.shape).filter((name) => name !== 'preview')
    if (args.length === 1 && args[0] === '--help') {
      console.log(op.description)
      console.log('JSON input fields: ' + (fields.join(', ') || 'none'))
      if (op.write) console.log('Defaults to --preview. Use --apply to request a change.')
      return
    }
    const options = { input: { type: 'string' } }
    for (const field of fields) options[kebab(field)] = { type: 'string' }
    if (op.write) {
      options.preview = { type: 'boolean' }
      options.apply = { type: 'boolean' }
    }
    const { values } = parseArgs({ args, options })
    if (values.input !== undefined && values.input !== '-') throw new Error()
    if (values.preview && values.apply) throw new Error()
    const input = values.input ? await stdinObject() : {}
    if (Object.hasOwn(input, 'preview')) throw new Error()
    for (const field of fields) {
      const value = values[kebab(field)]
      if (value === undefined) continue
      if (Object.hasOwn(input, field)) throw new Error()
      input[field] = ['version', 'testVersion', 'limit', 'granted', 'enabled'].includes(field)
        ? JSON.parse(value)
        : value
    }
    if (op.write) input.preview = !values.apply
    const client = createManagement()
    console.log(JSON.stringify(await client[op.name](input), null, 2))
  } catch (error) {
    console.error(
      error instanceof ManagementError ? error.message : 'Invalid arguments or input. Use --help.',
    )
    process.exitCode = 1
  }
}
