<script>
 import SignInButton from './SignInButton.svelte'
 let { header,footer,...props }=$props()
</script>
<section class="seer-card">
 {@render header?.()}
 <SignInButton {...props}/>
 {@render footer?.()}
</section>
