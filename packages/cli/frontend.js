const styles = `import '@seeridia/authority/style.css'
import '@seeridia/authority/brand/button.css'`

export function signInExample(frontend, framework, mode) {
  const props = `mode="${mode}" locale="zh-CN"`
  switch (frontend) {
    case 'html':
      return [
        'sign-in.html',
        `<!doctype html>
<html lang="zh-CN">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>使用 SEER 登录</title>
  <div id="sign-in"></div>
  <script type="module">
    import { mountSignIn } from '@seeridia/authority'
    ${styles.replaceAll('\n', '\n    ')}

    mountSignIn(document.getElementById('sign-in'), { mode: '${mode}', locale: 'zh-CN' })
  </script>
</html>
`,
      ]
    case 'react':
      return [
        'SignIn.jsx',
        `'use client'
import { SignInButton, UserMenu, useSession } from '@seeridia/authority-${framework === 'next' ? 'next/client' : 'react'}'
${styles}

export default function SignIn() {
  const { status } = useSession()
  if (status === 'authenticated') return <UserMenu locale="zh-CN" />
  return <SignInButton ${props} />
}
`,
      ]
    case 'vue':
      return [
        'SignIn.vue',
        `<script setup>
import { SignInButton, UserMenu, useSession } from '@seeridia/authority-${framework === 'nuxt' ? 'nuxt/client' : 'vue'}'
${styles}

const session = useSession()
</script>

<template>
  <UserMenu v-if="session.user" locale="zh-CN" />
  <SignInButton v-else ${props} />
</template>
`,
      ]
    case 'svelte':
      return [
        'SignIn.svelte',
        `<script>
  import { SignInButton, UserMenu, useSession } from '@seeridia/authority-svelte'
  ${styles.replaceAll('\n', '\n  ')}

  const session = useSession()
</script>

{#if $session.user}
  <UserMenu locale="zh-CN" />
{:else}
  <SignInButton ${props} />
{/if}
`,
      ]
    default:
      throw Error('Invalid frontend')
  }
}
