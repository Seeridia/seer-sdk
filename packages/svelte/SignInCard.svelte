<script>
 import SignInButton from './SignInButton.svelte'
 let { header,footer,...props }=$props()
</script>
<section class="seer-card" data-seer-layout={props.layout} data-seer-theme={props.theme}>
 {@render header?.()}
 <SignInButton {...props}/>
 {@render footer?.()}
</section>
