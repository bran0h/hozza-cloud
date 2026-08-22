<script setup lang="ts">
import { useLoadingBar } from 'naive-ui'

/**
 * Drives naive-ui's top progress bar from Nuxt's navigation hooks.
 *
 * Pages here `await useFetch(...)` in setup, so Suspense keeps the *current*
 * page on screen until the next one's data arrives. That is the right
 * behaviour — no blank flash — but with no other signal a folder change looks
 * like the app has frozen for however long the request takes.
 *
 * Must live inside NLoadingBarProvider, hence a component rather than a plugin.
 */
const bar = useLoadingBar()
const nuxtApp = useNuxtApp()

nuxtApp.hook('page:start', () => bar.start())
nuxtApp.hook('page:finish', () => bar.finish())
nuxtApp.hook('app:error', () => bar.error())
</script>

<template>
  <span aria-hidden="true" />
</template>
