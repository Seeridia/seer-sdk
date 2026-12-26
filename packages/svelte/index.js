import { readable } from 'svelte/store'
import { getDefaultAuth } from '@seeridia/authority'
export { createAuth } from '@seeridia/authority'
export { default as SignInButton } from './SignInButton.svelte'
export { default as SignInCard } from './SignInCard.svelte'
export { default as UserMenu } from './UserMenu.svelte'
export function useSession(client = getDefaultAuth()) {
  return readable(client.getSnapshot(), (set) => {
    const stop = client.subscribe(set)
    set(client.getSnapshot())
    if (typeof window !== 'undefined' && client.getSnapshot().status === 'loading') void client.getSession()
    return stop
  })
}
