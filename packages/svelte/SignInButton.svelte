<script>
  import { getDefaultAuth, loginLabel } from '@seeridia/authority'
  import { onMount } from 'svelte'
  let { client = getDefaultAuth(), mode = 'redirect', locale = 'en', returnTo, method, layout, theme, container, fallback, children } = $props()
  let state = $state(client.getSnapshot())
  onMount(() => {
    const stop=client.subscribe(next=>{state=next})
    if(client.getSnapshot().status==='loading') void client.getSession()
    return () => { stop(); if (mode==='embedded' && client.getSnapshot().phase==='waiting') void client.cancel() }
  })
  function submit(e) {
    e.preventDefault()
    if(state.phase==='waiting') return void client.cancel()
    if(state.phase==='unconfirmed')return void client.getSession()
    client.signIn({mode:state.phase==='blocked' && mode!=='embedded'?'redirect':mode,method,returnTo,fallback,locale,container,layout,theme})
  }
</script>
<form class="seer-inline" data-seer-layout={layout} data-seer-theme={theme} action={client.basePath + '/login'} method="post" onsubmit={submit}>
 {#if returnTo}<input type="hidden" name="returnTo" value={returnTo} />{/if}
 {#if method}<input type="hidden" name="method" value={method} />{/if}
 <button type="submit" class="seer-button"
   data-seer-plain={['waiting','unconfirmed'].includes(state.phase) ? '' : undefined}
   disabled={['checking','cancelling','redirecting','signing-out'].includes(state.phase)}>
   {#if state.phase==='waiting'}{locale.startsWith('zh')?'取消登录':'Cancel sign-in'}
   {:else if children}{@render children()}
   {:else}{loginLabel(['blocked','unconfirmed'].includes(state.phase)?state:{phase:'idle'},locale,mode)}{/if}
 </button>
 <span role="status">{state.phase==='idle'?'':[loginLabel(state,locale,mode),state.reference].filter(Boolean).join(' · ')}</span>
</form>
