// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  modules: ['@nuxtjs/supabase', '@nuxt/eslint'],
  devtools: { enabled: true },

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

  // naive-ui is CSS-in-JS; see PLAN.md §3 and app/plugins/naive-ui.server.ts
  build: {
    transpile: import.meta.env.PROD
      ? ['naive-ui', 'vueuc', '@css-render/vue3-ssr', '@juggle/resize-observer']
      : ['@juggle/resize-observer'],
  },
  compatibilityDate: '2025-07-15',

  css: ['~/assets/css/main.css'],

  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: { include: import.meta.dev ? ['naive-ui', 'vueuc'] : [] },
  },

  typescript: { typeCheck: false, strict: true },

  eslint: {
    config: {
      // Formatting belongs to Prettier. With both enabled, `eslint --fix` and
      // format-on-save disagree and rewrite each other's output on every save.
      stylistic: false,
    },
  },

  supabase: {
    /*
     * The module's own guard redirects the moment `useSupabaseSession()` reads
     * null, which on a reload with an expired token means "still refreshing"
     * rather than "signed out" — producing a visible bounce to /login and back.
     *
     * `app/middleware/auth.global.ts` does the same job but treats a session
     * cookie as in-progress rather than absent.
     */
    redirect: false,
    types: '~~/types/database.types.ts',
    cookieOptions: { sameSite: 'lax', secure: !import.meta.dev },
  },
})
