import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Auth, AuthOptions } from './index.js'
export * from './index.js'

export function toRequest(
  req: IncomingMessage,
  appUrl: string,
  options?: { body?: BodyInit; headersOnly?: boolean },
): Request
export function sendResponse(res: ServerResponse, response: Response): Promise<void>
export function createAuth(options?: AuthOptions): Auth & {
  handler(): (req: IncomingMessage, res: ServerResponse) => Promise<void>
}
