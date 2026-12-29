<script>
 import {getDefaultAuth} from '@seeridia/authority'
 import {onMount} from 'svelte'
 let { client=getDefaultAuth(),locale='en',children }=$props()
 let state=$state(client.getSnapshot())
 onMount(()=>{
   const stop=client.subscribe(next=>{state=next})
   if(client.getSnapshot().status==='loading')void client.getSession()
   return stop
 })
</script>
{#if state.user}
<div class="seer-inline">
 {#if children}{@render children(state.user)}{:else}{state.user.displayName}{/if}
 <button class="seer-button seer-secondary" type="button" onclick={()=>client.signOut()}>{locale.startsWith('zh')?'退出此应用':'Sign out of this app'}</button>
</div>
{/if}
