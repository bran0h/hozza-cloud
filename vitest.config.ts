import { defineVitestConfig } from '@nuxt/test-utils/config'

export default defineVitestConfig({
  test: {
    // The Nuxt environment gives components auto-imports, `~`/`~~` aliases and
    // the Vue runtime, which is what these components actually run against.
    environment: 'nuxt',
    include: ['test/unit/**/*.test.ts'],
  },
})
