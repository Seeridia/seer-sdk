<script>
 import {SignInButton,UserMenu,useSession} from '@seeridia/authority-svelte'
 const session=useSession()
</script>
<main>
 <h1>Blog</h1>
 <textarea aria-label="Draft" placeholder="Write a reply…"></textarea>
 {#if $session.user}<UserMenu/>{:else}<SignInButton mode="popup"/>{/if}
</main>
