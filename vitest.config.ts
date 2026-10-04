import { resolve } from 'node:path'
import { defineVitestConfig } from '@nuxt/test-utils/config'

export default defineVitestConfig({
  resolve: {
    alias: {
      // Nitro-only alias; see the stub for why.
      '#supabase/server': resolve(import.meta.dirname, 'test/stubs/supabase-server.ts'),
    },
  },
  test: {
    // The Nuxt environment gives components auto-imports, `~`/`~~` aliases and
    // the Vue runtime, which is what these components actually run against.
    environment: 'nuxt',
    include: ['test/unit/**/*.test.ts'],
  },
})
