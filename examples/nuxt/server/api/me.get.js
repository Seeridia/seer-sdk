import { auth } from '../utils/auth.js'
export default defineEventHandler(async (event) => {
  const result = await auth.guard(event)
  return result instanceof Response ? sendWebResponse(event, result) : result.user
})
