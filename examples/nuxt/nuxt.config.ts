export default defineNuxtConfig({
  modules: ['@seeridia/authority-nuxt'],
  devtools: { enabled: false },
  telemetry: false,
  compatibilityDate: '2026-01-01',
  routeRules: {
    '/auth/**': { headers: { 'cache-control': 'private, no-store' } },
    '/api/me': { headers: { 'cache-control': 'private, no-store' } },
  },
})
