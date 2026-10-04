// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  modules: ['@nuxtjs/supabase', '@nuxt/eslint'],
  devtools: { enabled: true },

  nitro: {
    experimental: { tasks: true },

    /*
     * maxDuration belongs here, not in vercel.json's `functions` block.
     *
     * Nuxt compiles to a single `__nitro` serverless function rather than one
     * file per route, so a per-path entry in vercel.json matches nothing. The
     * default 10s is not enough headroom for a purge that walks R2 object by
     * object.
     */
    vercel: { functions: { maxDuration: 60 } },
    /*
     * Only runs where the server is a long-lived process. On a platform that
     * spins handlers up per request there is nothing to hold a timer, which is
     * why the same routines are also reachable at POST /api/admin/maintenance
     * behind NUXT_CRON_SECRET for an external scheduler to call.
     */
    scheduledTasks: { '0 3 * * *': ['storage:maintenance'] },
  },

  app: {
    head: {
      link: [
        /*
         * The SVG is what modern browsers actually use — it stays sharp at any
         * tab size and needs no per-density variants. The PNG and the .ico are
         * fallbacks, and /favicon.ico is kept at the root because browsers ask
         * for that path directly whether or not a link tag says so.
         */
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon/favicon.svg' },
        { rel: 'icon', type: 'image/png', sizes: '96x96', href: '/favicon/favicon-96x96.png' },
        { rel: 'shortcut icon', href: '/favicon.ico' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/favicon/apple-touch-icon.png' },
        { rel: 'manifest', href: '/favicon/site.webmanifest' },
      ],
      meta: [
        // Matches the header colours in app/layouts/default.vue, so the browser
        // chrome does not sit against a strip of the wrong shade.
        { name: 'theme-color', media: '(prefers-color-scheme: light)', content: '#f5f5f5' },
        { name: 'theme-color', media: '(prefers-color-scheme: dark)', content: '#131418' },
        { name: 'apple-mobile-web-app-title', content: 'Hozzacloud' },
      ],
    },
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
    // Lets an external scheduler call /api/admin/maintenance without a session.
    cronSecret: '',

    /*
     * Supabase only sends auth email. A "someone shared a folder with you"
     * notice is ordinary transactional mail and needs its own sender; leave
     * these blank and sharing still works, it just does not notify.
     */
    smtp: {
      host: '',
      port: '465',
      user: '',
      pass: '',
      from: '',
    },
    public: {
      siteUrl: '',
      // Where roles are managed; linked from the admin panel.
      authUrl: 'https://auth.hozza.dev',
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
