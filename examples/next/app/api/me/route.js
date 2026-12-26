import { auth } from '../../../lib/auth.js'
export async function GET(req) {
  const result = await auth.guard(req)
  if (result instanceof Response) return result
  return Response.json(result.user, { headers: { 'cache-control': 'private, no-store' } })
}
