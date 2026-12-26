<script setup>
const session = useSeerSession()
</script>
<template>
  <main>
    <h1>Blog</h1>
    <SeerUserMenu v-if="session.user" /><SeerSignInButton v-else mode="popup" />
  </main>
</template>
