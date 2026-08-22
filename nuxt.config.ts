// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },

  modules: ['@nuxtjs/supabase'],

  // naive-ui is CSS-in-JS; see PLAN.md §3 and app/plugins/naive-ui.server.ts
  build: {
    transpile: import.meta.env.PROD
      ? ['naive-ui', 'vueuc', '@css-render/vue3-ssr', '@juggle/resize-observer']
      : ['@juggle/resize-observer'],
  },

  vite: {
    optimizeDeps: { include: import.meta.dev ? ['naive-ui', 'vueuc'] : [] },
  },

  supabase: {
    redirect: true,
    redirectOptions: {
      login: '/login',
      callback: '/confirm',
      // public share links must stay reachable while logged out
      exclude: ['/login', '/confirm', '/s/**'],
      cookieRedirect: true,
    },
    types: '~~/types/database.types.ts',
    cookieOptions: { sameSite: 'lax', secure: !import.meta.dev },
  },

  runtimeConfig: {
    // server-only — never expose these
    r2: {
      accountId: '',
      accessKeyId: '',
      secretAccessKey: '',
      bucket: '',
      // Override only for S3-compatible testing (MinIO); empty = real R2.
      endpoint: '',
    },
    shareCookieSecret: '',
    public: {
      siteUrl: '',
    },
  },

  typescript: { typeCheck: false, strict: true },
})
